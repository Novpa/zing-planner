import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import {
  NOTE_IMAGE_MAX_BYTES,
  NOTE_IMAGE_TYPES,
  NOTE_MAX_DEPTH,
  noteTitle,
  POSITION_STEP,
  type CreateNoteInput,
  type listNotesQuerySchema,
  type UpdateNoteInput,
} from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import { broadcast } from "../lib/realtime";
import { queueGoogleJob } from "./google-calendar.service";
import { markdownToNote } from "../lib/note-markdown";
import { saveVersion } from "../lib/note-versions";
import { MIME_BY_EXT, noteFilePath, saveNoteFile } from "../lib/note-files";
import { notify } from "./notifications.service";
import type { AccessClaims } from "../lib/tokens";
import { noteSummarySelect, snippet, toNoteDTO, toNoteSummaryDTO } from "../mappers/note.mapper";
import { resolveListPlace, visibleSpaceWhere } from "./spaces.service";

type ListQuery = z.output<typeof listNotesQuerySchema>;
const people = {
  createdBy: { select: { id: true, name: true } },
  updatedBy: { select: { id: true, name: true } },
} as const;

/** Notes are visible to whoever can see their space. */
export const visibleNoteWhere = (auth: Pick<AccessClaims, "sub">): Prisma.NoteWhereInput => ({ space: visibleSpaceWhere(auth) });

export async function findVisibleNote(auth: AccessClaims, id: string, { archived = false } = {}) {
  const note = await prisma.note.findFirst({
    where: {
      id,
      ...visibleNoteWhere(auth),
      ...(!archived && { archivedAt: null }),
    },
  });
  if (!note) throw notFound("Note");
  return note;
}

/** The tree changed (everyone refreshes it), and this note's Google Drive copies need updating. */
const changed = (noteId: string) => {
  broadcast("notes:changed");
  void queueGoogleJob({ type: "drive-note", noteId });
};

/** 1 for a top-level note, 2 for its sub-page, … */
async function depthOf(id: string) {
  let depth = 1;
  for (
    let cur = await prisma.note.findUnique({
      where: { id },
      select: { parentId: true },
    });
    cur?.parentId;
    depth++
  ) {
    cur = await prisma.note.findUnique({
      where: { id: cur.parentId },
      select: { parentId: true },
    });
  }
  return depth;
}

/** Every note below these ones (sub-pages are at most a few levels deep). */
async function descendantIds(ids: string[]) {
  const all: string[] = [];
  for (let level = ids; level.length;) {
    level = (
      await prisma.note.findMany({
        where: { parentId: { in: level } },
        select: { id: true },
      })
    ).map((n) => n.id);
    all.push(...level);
  }
  return all;
}

/** Levels in this note's own subtree, counting itself. */
async function subtreeHeight(id: string) {
  let height = 1;
  for (let level = [id]; ; height++) {
    level = (
      await prisma.note.findMany({
        where: { parentId: { in: level } },
        select: { id: true },
      })
    ).map((n) => n.id);
    if (!level.length) return height;
  }
}

async function nextPosition(where: Prisma.NoteWhereInput) {
  const agg = await prisma.note.aggregate({
    where: { ...where, archivedAt: null },
    _max: { position: true },
  });
  return (agg._max.position ?? 0) + POSITION_STEP;
}

/** A sub-page goes in its parent's space; a top-level note goes in a space, optionally inside a folder. */
async function resolvePlace(auth: AccessClaims, input: Pick<CreateNoteInput, "spaceId" | "folderId" | "parentId">, extraDepth = 0) {
  if (input.parentId) {
    const parent = await findVisibleNote(auth, input.parentId);
    if ((await depthOf(parent.id)) + 1 + extraDepth > NOTE_MAX_DEPTH) {
      throw new HttpError(400, `Sub-pages go ${NOTE_MAX_DEPTH} levels deep at most`, "too_deep");
    }
    return { spaceId: parent.spaceId, folderId: null, parentId: parent.id };
  }
  return {
    ...(await resolveListPlace(auth, {
      spaceId: input.spaceId,
      folderId: input.folderId,
    })),
    parentId: null,
  };
}

export async function createNote(auth: AccessClaims, input: CreateNoteInput) {
  const place = await resolvePlace(auth, input);
  if (input.id && (await prisma.note.count({ where: { id: input.id } }))) throw new HttpError(409, "That note already exists", "note_exists");
  const note = await prisma.note.create({
    data: {
      id: input.id,
      ...place,
      title: input.title ?? "",
      emoji: input.emoji ?? null,
      color: input.color ?? null,
      ...(input.markdown && markdownToNote(input.markdown)),
      position: await nextPosition(place),
      createdById: auth.sub,
      updatedById: auth.sub,
    },
    include: people,
  });
  // Written with content (e.g. a strategy document from Zing): that's its first version.
  if (note.ydoc) await saveVersion(prisma, note, "edit", auth.sub);
  changed(note.id);
  return toNoteDTO(note);
}

export async function getNote(auth: AccessClaims, id: string) {
  await findVisibleNote(auth, id, { archived: true });
  return toNoteDTO(await prisma.note.findUniqueOrThrow({ where: { id }, include: people }));
}

/** Rename/restyle, reorder, or move (to another space, folder, or under another note). */
export async function updateNote(auth: AccessClaims, id: string, input: UpdateNoteInput) {
  const note = await findVisibleNote(auth, id);
  const moving =
    (input.parentId !== undefined && input.parentId !== note.parentId) ||
    (input.spaceId !== undefined && input.spaceId !== note.spaceId) ||
    (input.folderId !== undefined && input.folderId !== note.folderId);

  let place: { spaceId: string; folderId: string | null; parentId: string | null } | undefined;
  if (moving) {
    const parentId = input.parentId !== undefined ? input.parentId : input.spaceId || input.folderId !== undefined ? null : note.parentId;
    if (parentId === id || (parentId && (await descendantIds([id])).includes(parentId))) {
      throw new HttpError(400, "A note can't go inside itself", "invalid_parent");
    }
    place = await resolvePlace(
      auth,
      {
        spaceId: input.spaceId ?? note.spaceId,
        folderId: input.folderId,
        parentId,
      },
      (await subtreeHeight(id)) - 1,
    );
  }
  const position = input.position ?? (place ? await nextPosition(place) : undefined);
  const below = place && place.spaceId !== note.spaceId ? await descendantIds([id]) : [];

  await prisma.$transaction([
    prisma.note.update({
      where: { id },
      data: {
        title: input.title,
        emoji: input.emoji,
        color: input.color,
        position,
        ...place,
        updatedById: auth.sub,
      },
    }),
    // Sub-pages always live in the same space as the page they sit under.
    ...(below.length
      ? [
          prisma.note.updateMany({
            where: { id: { in: below } },
            data: { spaceId: place!.spaceId },
          }),
        ]
      : []),
  ]);
  changed(id);
  return getNote(auth, id);
}

/** The creator or an admin/manager can archive; sub-pages go with it (and come back with it). */
export async function archiveNote(auth: AccessClaims, id: string) {
  const note = await findVisibleNote(auth, id);
  if (auth.role === "MEMBER" && note.createdById !== auth.sub) {
    throw new HttpError(403, "Only the person who created this note, or an admin or manager, can delete it", "forbidden");
  }
  const ids = [id, ...(await descendantIds([id]))];
  await prisma.note.updateMany({
    where: { id: { in: ids }, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  changed(id);
}

export async function restoreNote(auth: AccessClaims, id: string) {
  const note = await findVisibleNote(auth, id, { archived: true });
  if (!note.archivedAt) return getNote(auth, id);
  // Bring back what was archived together with it; if its parent is still archived, it returns to the top level.
  const ids = [id, ...(await descendantIds([id]))];
  const parentArchived =
    note.parentId &&
    (await prisma.note.count({
      where: { id: note.parentId, archivedAt: { not: null } },
    }));
  await prisma.$transaction([
    prisma.note.updateMany({
      where: { id: { in: ids }, archivedAt: note.archivedAt },
      data: { archivedAt: null },
    }),
    ...(parentArchived
      ? [
          prisma.note.update({
            where: { id },
            data: {
              parentId: null,
              position: await nextPosition({
                spaceId: note.spaceId,
                folderId: null,
                parentId: null,
              }),
            },
          }),
        ]
      : []),
  ]);
  changed(id);
  return getNote(auth, id);
}

/** Permanently delete (admins only); sub-pages go too. */
export async function deleteNote(auth: AccessClaims, id: string) {
  if (auth.role !== "ADMIN") throw new HttpError(403, "Only admins can delete notes for good. Archive it instead.", "forbidden");
  await findVisibleNote(auth, id, { archived: true });
  await prisma.note.delete({ where: { id } });
  changed(id);
}

/** Search (title and text), or the archive. */
export async function listNotes(auth: AccessClaims, { q, archived, spaceId, limit }: ListQuery) {
  const notes = await prisma.note.findMany({
    where: {
      ...visibleNoteWhere(auth),
      ...(spaceId && { spaceId }),
      archivedAt: archived === "true" ? { not: null } : null,
      ...(q && {
        OR: [{ title: { contains: q, mode: "insensitive" } }, { text: { contains: q, mode: "insensitive" } }],
      }),
    },
    select: { ...noteSummarySelect, text: true },
    orderBy: archived === "true" ? { archivedAt: "desc" } : { updatedAt: "desc" },
    take: limit,
  });
  return notes.map((n) => ({
    ...toNoteSummaryDTO(n),
    snippet: snippet(n.text, q),
  }));
}

/** Moving a folder to another space: its notes (and their sub-pages) go along. */
export async function moveFolderNotes(folderId: string, spaceId: string) {
  const roots = (await prisma.note.findMany({ where: { folderId }, select: { id: true } })).map((n) => n.id);
  const ids = [...roots, ...(await descendantIds(roots))];
  return prisma.note.updateMany({
    where: { id: { in: ids } },
    data: { spaceId },
  });
}

// ── Images & mentions ────────────────────────────────────────────────────────

/** Stores an image pasted or dropped into a note; returns the URL the editor embeds (same-origin, behind sign-in). */
export async function uploadImage(auth: AccessClaims, id: string, mime: string | undefined, data: Buffer) {
  await findVisibleNote(auth, id);
  if (!mime || !(NOTE_IMAGE_TYPES as readonly string[]).includes(mime)) throw new HttpError(415, "Images only (PNG, JPEG, GIF or WebP)", "unsupported_type");
  if (!data.length || data.length > NOTE_IMAGE_MAX_BYTES) throw new HttpError(413, "Images can be up to 4 MB", "too_large");
  const file = await saveNoteFile(id, mime, data);
  return { url: `/api/v1/notes/${id}/images/${file}` };
}

/** Where an image is on disk, if the caller can see its note (archived ones too, so restored notes keep their images). */
export async function imageFile(auth: AccessClaims, id: string, file: string) {
  await findVisibleNote(auth, id, { archived: true });
  try {
    return {
      path: noteFilePath(id, file),
      mime: MIME_BY_EXT[file.split(".").pop()!],
    };
  } catch {
    throw notFound("Image");
  }
}

const recentMentions = new Map<string, number>();
const MENTION_COOLDOWN_MS = 10 * 60_000;

/** "@Name" typed in a note: tell them (once per 10 minutes per note), if they can see it. */
export async function mention(auth: AccessClaims, id: string, userId: string) {
  const note = await findVisibleNote(auth, id);
  if (userId === auth.sub) return;
  const user = await prisma.user.findFirst({
    where: { id: userId, active: true },
    select: { id: true, role: true },
  });
  if (!user) throw notFound("User");
  if (
    !(await prisma.note.count({
      where: { id, ...visibleNoteWhere({ sub: user.id }) },
    }))
  ) {
    throw new HttpError(400, "They can't see this note (it's in a private space)", "not_visible");
  }
  const key = `${id}:${userId}`;
  if (Date.now() - (recentMentions.get(key) ?? 0) < MENTION_COOLDOWN_MS) return;
  recentMentions.set(key, Date.now());
  const me = await prisma.user.findUniqueOrThrow({
    where: { id: auth.sub },
    select: { name: true },
  });
  await notify(userId, "note.mention", {
    noteId: id,
    title: noteTitle(note),
    byName: me.name,
  });
}
