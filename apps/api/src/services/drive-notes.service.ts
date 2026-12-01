import { createHash } from "node:crypto";
import fs from "node:fs";
import type { CalendarAccount, DriveNoteFile, Folder, Note, Space, User } from "@prisma/client";
import { APP_NAME, noteTitle } from "@orbit/shared";
import * as google from "../lib/google";
import { env } from "../lib/env";
import { prisma } from "../lib/prisma";
import { currentCompanyId } from "../lib/tenant";
import { MIME_BY_EXT, noteFilePath } from "../lib/note-files";
import { noteHtml } from "../lib/note-html";
import { googleAccessToken } from "./google-calendar.service";
import { visibleSpaceWhere } from "./spaces.service";

/**
 * "Copy my notes to Google Drive": a one-way copy of every note someone can see, as Google Docs in
 * their own Drive (Zing Planner notes / Space / Folder / Note). Zing Planner stays the original; the Doc is replaced
 * when the note changes. Private spaces only reach their members' Drives. Notes that are deleted, or
 * that the person can no longer see, go to the Drive trash.
 */

const ROOT_NAME = `${APP_NAME} notes`;
const MAX_INLINE_IMAGE = 2 * 1024 * 1024;

type Account = CalendarAccount & { user: User };
interface Ctx {
  account: Account;
  token: string;
  rows: Map<string, DriveNoteFile>;
  rootId: string;
}

export const driveGranted = (account: Pick<CalendarAccount, "scopes">) => account.scopes.split(" ").includes(google.DRIVE_SCOPE);

const key = (kind: string, refId: string) => `${kind}:${refId}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const notFound = (err: unknown) => err instanceof google.GoogleApiError && err.status === 404;

/** One sync per account at a time (two jobs racing would create duplicate folders). */
const running = new Map<string, Promise<unknown>>();
function exclusive<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
  const prev = running.get(accountId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  running.set(
    accountId,
    next.finally(() => running.get(accountId) === next && running.delete(accountId)),
  );
  return next;
}

/** Images uploaded to the note are embedded (Google can't fetch them: they're behind sign-in). */
function embedImage(url: string): string | null {
  const m = /^\/api\/v1\/notes\/([a-z0-9]+)\/images\/([a-f0-9]{24}\.(png|jpg|gif|webp))$/.exec(url);
  if (!m) return /^https?:\/\//.test(url) ? url : null;
  try {
    const file = noteFilePath(m[1], m[2]);
    if (fs.statSync(file).size > MAX_INLINE_IMAGE) return null;
    return `data:${MIME_BY_EXT[m[3]]};base64,${fs.readFileSync(file).toString("base64")}`;
  } catch {
    return null;
  }
}

async function context(accountId: string): Promise<Ctx | null> {
  const account = await prisma.calendarAccount.findUnique({ where: { id: accountId }, include: { user: true } });
  if (!account?.driveNotes || !driveGranted(account) || !account.user.active || account.user.companyId !== currentCompanyId()) return null;
  const token = await googleAccessToken(account);
  const rows = new Map((await prisma.driveNoteFile.findMany({ where: { accountId } })).map((r) => [key(r.kind, r.refId), r]));
  return { account, token, rows, rootId: await ensureRoot(account, token, rows) };
}

/** The "Zing Planner notes" folder; recreated (with everything in it) if they deleted it. */
async function ensureRoot(account: Account, token: string, rows: Map<string, DriveNoteFile>) {
  if (account.driveRootId) {
    const root = await google.getDriveFile(token, account.driveRootId).catch((err) => (notFound(err) ? null : Promise.reject(err)));
    if (root && !root.trashed) {
      // Made before the app was renamed: give it the current name.
      if (root.name && root.name !== ROOT_NAME) await google.patchDriveFile(token, root.id, { name: ROOT_NAME }).catch(() => {});
      return root.id;
    }
  }
  const root = await google.createDriveFolder(token, ROOT_NAME);
  await prisma.$transaction([
    prisma.driveNoteFile.deleteMany({ where: { accountId: account.id } }),
    prisma.calendarAccount.update({ where: { id: account.id }, data: { driveRootId: root.id } }),
  ]);
  rows.clear();
  return root.id;
}

async function saveRow(ctx: Ctx, kind: string, refId: string, data: { fileId: string; parentId: string; hash: string }) {
  const row = await prisma.driveNoteFile.upsert({
    where: { accountId_kind_refId: { accountId: ctx.account.id, kind, refId } },
    create: { accountId: ctx.account.id, kind, refId, ...data },
    update: { ...data, syncedAt: new Date() },
  });
  ctx.rows.set(key(kind, refId), row);
}

/** A Drive folder for a space or folder, renamed/moved when that changes. */
async function ensureFolder(ctx: Ctx, kind: "space" | "folder", refId: string, name: string, parentId: string): Promise<string> {
  const row = ctx.rows.get(key(kind, refId));
  if (row) {
    if (row.hash === name && row.parentId === parentId) return row.fileId;
    try {
      await google.patchDriveFile(ctx.token, row.fileId, { name, ...(row.parentId !== parentId && { addParent: parentId, removeParent: row.parentId }) });
      await saveRow(ctx, kind, refId, { fileId: row.fileId, parentId, hash: name });
      return row.fileId;
    } catch (err) {
      if (!notFound(err)) throw err; // they deleted it in Drive: make a new one
    }
  }
  const folder = await google.createDriveFolder(ctx.token, name, parentId);
  await saveRow(ctx, kind, refId, { fileId: folder.id, parentId, hash: name });
  return folder.id;
}

type Place = { notes: Map<string, Note>; spaces: Map<string, Space>; folders: Map<string, Folder> };

/** "Launch plan › Day one": sub-pages sit next to their top page, named with their path. */
function pathName(note: Note, place: Place) {
  const titles: string[] = [];
  for (let n: Note | undefined = note; n; n = n.parentId ? place.notes.get(n.parentId) : undefined) titles.unshift(`${n.emoji ? `${n.emoji} ` : ""}${noteTitle(n)}`);
  return titles.join(" › ");
}

function rootOf(note: Note, place: Place) {
  let n = note;
  while (n.parentId && place.notes.get(n.parentId)) n = place.notes.get(n.parentId)!;
  return n;
}

async function syncNote(ctx: Ctx, note: Note, place: Place) {
  const top = rootOf(note, place);
  const space = place.spaces.get(note.spaceId)!;
  let parentId = await ensureFolder(ctx, "space", space.id, `${space.emoji} ${space.name}`, ctx.rootId);
  const folder = top.folderId ? place.folders.get(top.folderId) : undefined;
  if (folder) parentId = await ensureFolder(ctx, "folder", folder.id, `${folder.emoji} ${folder.name}`, parentId);

  const name = pathName(note, place);
  const header = `<p style="color:#71717a"><i>A copy from Zing Planner, updated automatically. Edit it in Zing Planner: changes made here are replaced at the next sync.</i> <a href="${env.webOrigin}/notes/${note.id}">Open in Zing Planner</a></p>`;
  const html = noteHtml({ title: name, emoji: null, ydoc: note.ydoc ? new Uint8Array(note.ydoc) : null }, { origin: env.webOrigin, image: embedImage, header });
  const hash = sha(`${name}\n${parentId}\n${html}`);
  const row = ctx.rows.get(key("note", note.id));
  if (row?.hash === hash) return;

  if (row) {
    try {
      const moved = row.parentId !== parentId;
      await google.updateDriveDoc(ctx.token, row.fileId, { name, html, ...(moved && { addParent: parentId, removeParent: row.parentId }) });
      await saveRow(ctx, "note", note.id, { fileId: row.fileId, parentId, hash });
      return;
    } catch (err) {
      if (!notFound(err)) throw err;
    }
  }
  const doc = await google.createDriveDoc(ctx.token, name, parentId, html);
  await saveRow(ctx, "note", note.id, { fileId: doc.id, parentId, hash });
}

/** Their copy goes to the Drive trash (recoverable there for 30 days). */
async function trash(ctx: Ctx, row: DriveNoteFile) {
  await google.patchDriveFile(ctx.token, row.fileId, { trashed: true }).catch((err) => (notFound(err) ? null : Promise.reject(err)));
  await prisma.driveNoteFile.delete({ where: { id: row.id } }).catch(() => {});
  ctx.rows.delete(key(row.kind, row.refId));
}

/** Everything this person can see right now, with what's needed to place it. */
async function visiblePlace(user: User): Promise<Place> {
  const spaces = await prisma.space.findMany({ where: visibleSpaceWhere({ sub: user.id }), include: { folders: true } });
  const notes = await prisma.note.findMany({ where: { spaceId: { in: spaces.map((s) => s.id) }, archivedAt: null } });
  return {
    notes: new Map(notes.map((n) => [n.id, n])),
    spaces: new Map(spaces.map((s) => [s.id, s])),
    folders: new Map(spaces.flatMap((s) => s.folders).map((f) => [f.id, f])),
  };
}

async function recordResult(accountId: string, error: unknown) {
  const message =
    error instanceof google.GoogleApiError && error.status === 403
      ? "Google Drive access is missing. Turn the Drive copy off and on again to re-allow it."
      : error
        ? "Couldn't update your Drive copy. Zing Planner will try again."
        : null;
  if (error) console.error("[drive-notes] sync failed", accountId, error instanceof Error ? error.message : error);
  await prisma.calendarAccount.update({ where: { id: accountId }, data: { driveError: message, ...(!error && { driveSyncedAt: new Date() }) } }).catch(() => {});
}

/** Full pass for one person: add/update what they can see, trash what they can't any more. */
export function syncAccount(accountId: string) {
  return exclusive(accountId, async () => {
    let error: unknown = null;
    try {
      const ctx = await context(accountId);
      if (!ctx) return;
      const place = await visiblePlace(ctx.account.user);
      for (const note of place.notes.values()) await syncNote(ctx, note, place);
      // Then remove what's no longer theirs: notes first, then empty folders.
      for (const row of [...ctx.rows.values()].filter((r) => r.kind === "note" && !place.notes.has(r.refId))) await trash(ctx, row);
      const used = new Set([...ctx.rows.values()].map((r) => r.parentId));
      for (const row of [...ctx.rows.values()].filter((r) => r.kind !== "note")) {
        const gone = row.kind === "space" ? !place.spaces.has(row.refId) : !place.folders.has(row.refId);
        if (gone || !used.has(row.fileId)) await trash(ctx, row);
      }
    } catch (err) {
      error = err;
    }
    await recordResult(accountId, error);
  });
}

/** The note plus every sub-page under it (their Doc names include its title), whatever their state. */
async function withSubpages(noteId: string) {
  const ids = [noteId];
  for (let level = [noteId]; level.length;) {
    level = (await prisma.note.findMany({ where: { parentId: { in: level } }, select: { id: true } })).map((n) => n.id);
    ids.push(...level);
  }
  return ids;
}

/** One note changed (edited, renamed, moved, deleted, restored): update every Drive copy of it. */
export async function syncNoteEverywhere(noteId: string) {
  // Only people in the note's company (this runs inside it: see runGoogleJob).
  const accounts = await prisma.calendarAccount.findMany({ where: { driveNotes: true, user: { companyId: currentCompanyId() } }, select: { id: true } });
  if (!accounts.length) return;
  const ids = await withSubpages(noteId);
  for (const { id } of accounts) {
    await exclusive(id, async () => {
      let error: unknown = null;
      try {
        const ctx = await context(id);
        if (!ctx) return;
        const place = await visiblePlace(ctx.account.user);
        for (const noteId of ids) {
          const note = place.notes.get(noteId);
          const row = ctx.rows.get(key("note", noteId));
          if (note) await syncNote(ctx, note, place);
          else if (row) await trash(ctx, row); // deleted, or they can't see it any more
        }
      } catch (err) {
        error = err;
      }
      await recordResult(id, error);
    });
  }
}
