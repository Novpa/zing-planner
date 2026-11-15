import type { Note } from "@prisma/client";
import type { NoteDTO, NoteSummaryDTO } from "@orbit/shared";

type Person = { id: string; name: string } | null;
export const noteSummarySelect = {
  id: true,
  title: true,
  emoji: true,
  color: true,
  spaceId: true,
  folderId: true,
  parentId: true,
  position: true,
  updatedAt: true,
  createdById: true,
} as const;

export function toNoteSummaryDTO(n: Pick<Note, keyof typeof noteSummarySelect>): NoteSummaryDTO {
  return {
    id: n.id,
    title: n.title,
    emoji: n.emoji,
    color: n.color,
    spaceId: n.spaceId,
    folderId: n.folderId,
    parentId: n.parentId,
    position: n.position,
    updatedAt: n.updatedAt.toISOString(),
    createdById: n.createdById,
  };
}

export function toNoteDTO(n: Note & { createdBy: Person; updatedBy: Person }): NoteDTO {
  return {
    ...toNoteSummaryDTO(n),
    createdBy: n.createdBy && { id: n.createdBy.id, name: n.createdBy.name },
    updatedBy: n.updatedBy && { id: n.updatedBy.id, name: n.updatedBy.name },
    createdAt: n.createdAt.toISOString(),
    archivedAt: n.archivedAt?.toISOString() ?? null,
  };
}

/** A short excerpt around the first match, for search results. */
export function snippet(text: string, q: string | undefined, width = 120) {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = q ? flat.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return flat.slice(0, width);
  const start = Math.max(0, at - 40);
  return (start ? "…" : "") + flat.slice(start, start + width) + (start + width < flat.length ? "…" : "");
}
