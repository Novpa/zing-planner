import type { NoteVersionReason } from "@orbit/shared";
import { prisma } from "./prisma";

/** While people edit, a note keeps at most one version per this long (plus one when the last editor leaves). */
export const EDIT_VERSION_EVERY_MS = 10 * 60_000;

type Db = Pick<typeof prisma, "noteVersion">;
interface NoteState {
  id: string;
  companyId: string;
  title: string;
  ydoc: Uint8Array | null;
  text: string;
}

/** Saves a copy of the note as it is now. Versions are never deleted (only with the note itself). */
export function saveVersion(db: Db, note: NoteState, reason: NoteVersionReason, userId: string | null) {
  return db.noteVersion.create({
    data: {
      companyId: note.companyId,
      noteId: note.id,
      title: note.title,
      ydoc: Buffer.from(note.ydoc ?? new Uint8Array()),
      text: note.text,
      reason,
      createdById: userId,
    },
  });
}

/**
 * After an edit was saved: keep a version when the text changed since the last one, and the last one is
 * old enough (`final`, when the last editor leaves, skips the wait).
 */
export async function versionAfterEdit(note: NoteState, userId: string | null, { final = false, now = new Date() } = {}) {
  if (!note.ydoc) return null;
  const last = await prisma.noteVersion.findFirst({
    where: { noteId: note.id },
    orderBy: { createdAt: "desc" },
    select: { text: true, title: true, createdAt: true },
  });
  if (last && last.text === note.text && last.title === note.title) return null;
  if (last && !final && now.getTime() - last.createdAt.getTime() < EDIT_VERSION_EVERY_MS) return null;
  return saveVersion(prisma, note, "edit", userId);
}
