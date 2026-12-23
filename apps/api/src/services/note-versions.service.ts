import type { NoteVersion } from "@prisma/client";
import type { NoteVersionDetailDTO, NoteVersionDTO, NoteVersionReason } from "@orbit/shared";
import { notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import { broadcast } from "../lib/realtime";
import { flushNote, replaceNoteContent } from "../lib/notes-collab";
import { saveVersion } from "../lib/note-versions";
import type { AccessClaims } from "../lib/tokens";
import { findVisibleNote } from "./notes.service";

const PREVIEW_CHARS = 140;
const author = { createdBy: { select: { id: true, name: true } } } as const;
type WithAuthor = NoteVersion & { createdBy: { id: string; name: string } | null };

function toDTO(v: Pick<WithAuthor, "id" | "noteId" | "title" | "reason" | "createdBy" | "createdAt" | "text">): NoteVersionDTO {
  return {
    id: v.id,
    noteId: v.noteId,
    title: v.title,
    reason: v.reason as NoteVersionReason,
    createdBy: v.createdBy,
    createdAt: v.createdAt.toISOString(),
    preview: v.text.replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARS),
  };
}

/** Newest first. Whoever can see the note can see its history. */
export async function listVersions(auth: AccessClaims, noteId: string): Promise<NoteVersionDTO[]> {
  await findVisibleNote(auth, noteId);
  const versions = await prisma.noteVersion.findMany({
    where: { noteId },
    orderBy: { createdAt: "desc" },
    select: { id: true, noteId: true, title: true, reason: true, createdAt: true, text: true, ...author },
  });
  return versions.map(toDTO);
}

async function findVersion(noteId: string, versionId: string) {
  const version = await prisma.noteVersion.findFirst({ where: { id: versionId, noteId }, include: author });
  if (!version) throw notFound("Version");
  return version;
}

export async function getVersion(auth: AccessClaims, noteId: string, versionId: string): Promise<NoteVersionDetailDTO> {
  const note = await findVisibleNote(auth, noteId);
  const version = await findVersion(noteId, versionId);
  return { ...toDTO(version), ydoc: Buffer.from(version.ydoc).toString("base64"), text: version.text, currentText: note.text };
}

/**
 * Puts an old version back. What the note says now is kept as a version first, so a restore can
 * itself be undone from History.
 */
export async function restoreVersion(auth: AccessClaims, noteId: string, versionId: string) {
  await findVisibleNote(auth, noteId);
  const version = await findVersion(noteId, versionId);
  await keepCurrent(noteId, "before-restore", auth.sub);
  await replaceNoteContent(noteId, version.ydoc, auth.sub);
  if (version.title) await prisma.note.update({ where: { id: noteId }, data: { title: version.title } });
  broadcast("notes:changed");
}

/** A version of the note as it is right now (live edits included, since they're saved first). */
export async function keepCurrent(noteId: string, reason: NoteVersionReason, userId: string) {
  await flushNote(noteId);
  const note = await prisma.note.findUniqueOrThrow({
    where: { id: noteId },
    select: { id: true, companyId: true, title: true, ydoc: true, text: true },
  });
  return saveVersion(prisma, note, reason, userId);
}
