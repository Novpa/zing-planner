import { Prisma } from "@prisma/client";
import { POSITION_STEP, type CreateFolderInput, type CreateSpaceInput, type SpaceDTO, type UpdateFolderInput, type UpdateSpaceInput } from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import type { AccessClaims } from "../lib/tokens";
import { toFolderDTO, toListSummaryDTO, toSpaceDTO, type ListCounts } from "../mappers/space.mapper";
import { noteSummarySelect, toNoteSummaryDTO } from "../mappers/note.mapper";
import { tableSummarySelect, toTableSummaryDTO } from "../mappers/table.mapper";
import { moveFolderNotes } from "./notes.service";
import { queueDriveAll } from "./google-calendar.service";
import { activeCompany, hasFeature } from "./companies.service";

const DEFAULT_SPACE = { name: "General", emoji: "🏠", color: "#6366f1" };

/** Public spaces, plus private ones you're a member of. Private means private: admins aren't an exception. */
export function visibleSpaceWhere(auth: Pick<AccessClaims, "sub">): Prisma.SpaceWhereInput {
  return { OR: [{ isPrivate: false }, { members: { some: { userId: auth.sub } } }] };
}

/** Loads a space the caller can see, or 404s (hidden spaces don't reveal they exist). */
export async function findVisibleSpace(auth: AccessClaims, id: string) {
  const space = await prisma.space.findFirst({ where: { AND: [{ id }, visibleSpaceWhere(auth)] }, include: { members: true } });
  if (!space) throw notFound("Space");
  return space;
}

/** Where a list goes when no space is given: the first space you can see, or a fresh "General". */
export async function defaultSpaceId(auth: AccessClaims): Promise<string> {
  const first = await prisma.space.findFirst({ where: { isPrivate: false }, orderBy: { position: "asc" }, select: { id: true } });
  if (first) return first.id;
  return (await prisma.space.create({ data: { ...DEFAULT_SPACE, position: POSITION_STEP, createdById: auth.sub } })).id;
}

async function nextPosition(where: "space" | { spaceId: string; folderId: string | null } | { folderSpaceId: string }) {
  const agg =
    where === "space"
      ? await prisma.space.aggregate({ _max: { position: true } })
      : "folderSpaceId" in where
        ? await prisma.folder.aggregate({ where: { spaceId: where.folderSpaceId }, _max: { position: true } })
        : await prisma.project.aggregate({ where: { spaceId: where.spaceId, folderId: where.folderId }, _max: { position: true } });
  return (agg._max.position ?? 0) + POSITION_STEP;
}
export const nextListPosition = (spaceId: string, folderId: string | null) => nextPosition({ spaceId, folderId });

async function listCounts(listIds: string[]): Promise<Map<string, ListCounts>> {
  const rows = await prisma.task.groupBy({
    by: ["projectId", "status"],
    where: { projectId: { in: listIds }, parentId: null, status: { not: "CANCELLED" } },
    _count: { _all: true },
  });
  const counts = new Map<string, ListCounts>();
  for (const r of rows) {
    const c = counts.get(r.projectId!) ?? { openCount: 0, doneCount: 0 };
    if (r.status === "DONE") c.doneCount += r._count._all;
    else c.openCount += r._count._all;
    counts.set(r.projectId!, c);
  }
  return counts;
}

/** Everything the sidebar shows, in one go: visible spaces → folders → lists, with progress counts. */
export async function tree(auth: AccessClaims): Promise<SpaceDTO[]> {
  const company = await activeCompany(auth.companyId);
  const withNotes = hasFeature(company, "notes");
  const withTables = hasFeature(company, "tables");
  const spaces = await prisma.space.findMany({
    where: visibleSpaceWhere(auth),
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      members: { select: { userId: true } },
      folders: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
      lists: { where: { archived: false }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
      notes: { where: { archivedAt: null }, select: noteSummarySelect, orderBy: [{ position: "asc" }, { createdAt: "asc" }], ...(!withNotes && { take: 0 }) }, // Notes switched off
      tables: { where: { archivedAt: null }, select: tableSummarySelect, orderBy: [{ position: "asc" }, { createdAt: "asc" }], ...(!withTables && { take: 0 }) },
    },
  });
  const counts = await listCounts(spaces.flatMap((s) => s.lists.map((l) => l.id)));
  return spaces.map((s) => {
    const lists = s.lists.map((l) => toListSummaryDTO(l, counts.get(l.id)));
    return toSpaceDTO(
      s,
      s.folders.map((f) => toFolderDTO(f, lists.filter((l) => l.folderId === f.id))),
      lists.filter((l) => !l.folderId),
      s.notes.map(toNoteSummaryDTO),
      s.tables.map(toTableSummaryDTO),
    );
  });
}

async function assertActiveUsers(ids: string[]) {
  const found = await prisma.user.count({ where: { id: { in: ids }, active: true } });
  if (found !== new Set(ids).size) throw new HttpError(400, "Some people weren't found", "invalid_members");
}

export async function createSpace(auth: AccessClaims, input: CreateSpaceInput) {
  const memberIds = [...new Set([auth.sub, ...(input.memberIds ?? [])])];
  if (input.isPrivate) await assertActiveUsers(memberIds);
  const space = await prisma.space.create({
    data: {
      name: input.name,
      emoji: input.emoji,
      color: input.color,
      isPrivate: input.isPrivate ?? false,
      position: await nextPosition("space"),
      createdById: auth.sub,
      ...(input.isPrivate && { members: { create: memberIds.map((userId) => ({ userId })) } }),
    },
  });
  return space.id;
}

/** Anyone who can see a space can edit it. Making it private keeps you in it, so you can't lock yourself out. */
export async function updateSpace(auth: AccessClaims, id: string, input: UpdateSpaceInput) {
  const space = await findVisibleSpace(auth, id);
  const isPrivate = input.isPrivate ?? space.isPrivate;
  let memberIds: string[] | undefined;
  if (input.memberIds || (isPrivate && !space.isPrivate)) {
    memberIds = [...new Set([auth.sub, ...(input.memberIds ?? space.members.map((m) => m.userId))])];
    await assertActiveUsers(memberIds);
  }
  await prisma.$transaction([
    prisma.space.update({
      where: { id },
      data: { name: input.name, emoji: input.emoji, color: input.color, isPrivate, position: input.position },
    }),
    ...(memberIds
      ? [
          prisma.spaceMember.deleteMany({ where: { spaceId: id, userId: { notIn: memberIds } } }),
          prisma.spaceMember.createMany({ data: memberIds.map((userId) => ({ spaceId: id, userId })), skipDuplicates: true }),
        ]
      : []),
  ]);
  void queueDriveAll(); // names, places or who can see it changed: Drive copies follow
}

/** Only admins and managers delete spaces, and only empty ones: lists (even archived) must be moved out first. */
export async function deleteSpace(auth: AccessClaims, id: string) {
  if (auth.role === "MEMBER") throw new HttpError(403, "Only admins and managers can delete a space", "forbidden");
  await findVisibleSpace(auth, id);
  const lists = await prisma.project.count({ where: { spaceId: id } });
  if (lists) throw new HttpError(409, `Move its ${lists} list${lists === 1 ? "" : "s"} to another space first (archived ones too)`, "space_not_empty");
  // Archived notes go with the space; live ones must be moved or archived first.
  const notes = await prisma.note.count({ where: { spaceId: id, archivedAt: null } });
  if (notes) throw new HttpError(409, `Move or archive its ${notes} note${notes === 1 ? "" : "s"} first`, "space_not_empty");
  const tables = await prisma.dataTable.count({ where: { spaceId: id, archivedAt: null } });
  if (tables) throw new HttpError(409, `Move or archive its ${tables} table${tables === 1 ? "" : "s"} first`, "space_not_empty");
  await prisma.space.delete({ where: { id } });
}

// ── Folders ──────────────────────────────────────────────────────────────────

async function findVisibleFolder(auth: AccessClaims, id: string) {
  const folder = await prisma.folder.findFirst({ where: { id, space: visibleSpaceWhere(auth) } });
  if (!folder) throw notFound("Folder");
  return folder;
}

export async function createFolder(auth: AccessClaims, input: CreateFolderInput) {
  await findVisibleSpace(auth, input.spaceId);
  const folder = await prisma.folder.create({
    data: { ...input, color: input.color ?? null, position: await nextPosition({ folderSpaceId: input.spaceId }) },
  });
  return toFolderDTO(folder, []);
}

/** Moving a folder to another space takes its lists along. */
export async function updateFolder(auth: AccessClaims, id: string, input: UpdateFolderInput) {
  const folder = await findVisibleFolder(auth, id);
  const moving = input.spaceId && input.spaceId !== folder.spaceId;
  if (moving) await findVisibleSpace(auth, input.spaceId!);
  const position = input.position ?? (moving ? await nextPosition({ folderSpaceId: input.spaceId! }) : undefined);
  await prisma.$transaction([
    prisma.folder.update({ where: { id }, data: { ...input, position } }),
    ...(moving ? [prisma.project.updateMany({ where: { folderId: id }, data: { spaceId: input.spaceId } })] : []),
  ]);
  if (moving) await moveFolderNotes(id, input.spaceId!);
  void queueDriveAll(); // names, places or who can see it changed: Drive copies follow
}

/** Deleting a folder keeps its lists and notes: they move up into the space. */
export async function deleteFolder(auth: AccessClaims, id: string) {
  const folder = await findVisibleFolder(auth, id);
  const start = await nextPosition({ spaceId: folder.spaceId, folderId: null });
  const lists = await prisma.project.findMany({ where: { folderId: id }, orderBy: { position: "asc" }, select: { id: true } });
  const noteStart = ((await prisma.note.aggregate({ where: { spaceId: folder.spaceId, folderId: null, parentId: null }, _max: { position: true } }))._max.position ?? 0) + POSITION_STEP;
  const notes = await prisma.note.findMany({ where: { folderId: id }, orderBy: { position: "asc" }, select: { id: true } });
  await prisma.$transaction([
    ...lists.map((l, i) => prisma.project.update({ where: { id: l.id }, data: { folderId: null, position: start + i * POSITION_STEP } })),
    ...notes.map((n, i) => prisma.note.update({ where: { id: n.id }, data: { folderId: null, position: noteStart + i * POSITION_STEP } })),
    prisma.folder.delete({ where: { id } }),
  ]);
  void queueDriveAll(); // names, places or who can see it changed: Drive copies follow
}

/** Validates where a list should live and returns its space (a folder decides the space). */
export async function resolveListPlace(auth: AccessClaims, place: { spaceId?: string; folderId?: string | null }) {
  if (place.folderId) {
    const folder = await findVisibleFolder(auth, place.folderId);
    if (place.spaceId && place.spaceId !== folder.spaceId) throw new HttpError(400, "That folder is in another space", "folder_space_mismatch");
    return { spaceId: folder.spaceId, folderId: folder.id };
  }
  const spaceId = place.spaceId ?? (await defaultSpaceId(auth));
  await findVisibleSpace(auth, spaceId);
  return { spaceId, folderId: null };
}
