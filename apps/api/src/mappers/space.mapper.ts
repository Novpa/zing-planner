import type { Folder, Project, Space } from "@prisma/client";
import type { FolderDTO, ListSummaryDTO, NoteSummaryDTO, SpaceDTO, TableSummaryDTO } from "@orbit/shared";

export type ListCounts = { openCount: number; doneCount: number };

export function toListSummaryDTO(l: Project, counts: ListCounts = { openCount: 0, doneCount: 0 }): ListSummaryDTO {
  return {
    id: l.id,
    name: l.name,
    emoji: l.emoji,
    color: l.color,
    spaceId: l.spaceId,
    folderId: l.folderId,
    position: l.position,
    ...counts,
  };
}

export function toFolderDTO(f: Folder, lists: ListSummaryDTO[]): FolderDTO {
  return { id: f.id, spaceId: f.spaceId, name: f.name, emoji: f.emoji, color: f.color, position: f.position, lists };
}

export function toSpaceDTO(
  s: Space & { members: { userId: string }[] },
  folders: FolderDTO[],
  lists: ListSummaryDTO[],
  notes: NoteSummaryDTO[] = [],
  tables: TableSummaryDTO[] = [],
): SpaceDTO {
  return {
    id: s.id,
    name: s.name,
    emoji: s.emoji,
    color: s.color,
    isPrivate: s.isPrivate,
    position: s.position,
    memberIds: s.isPrivate ? s.members.map((m) => m.userId) : [],
    folders,
    lists,
    notes,
    tables,
  };
}
