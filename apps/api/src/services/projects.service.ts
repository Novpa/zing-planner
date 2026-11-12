import type { CreateProjectInput, UpdateProjectInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import { toProjectDTO } from "../mappers/project.mapper";
import { nextListPosition, resolveListPlace, visibleSpaceWhere } from "./spaces.service";

// Projects are shown as "Lists" in the app; they live in a space, optionally inside a folder.

export async function list(auth: AccessClaims, { includeArchived }: { includeArchived: boolean }) {
  const projects = await prisma.project.findMany({
    where: { ...(includeArchived ? {} : { archived: false }), space: visibleSpaceWhere(auth) },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { tasks: { where: { status: { in: ["TODO", "IN_PROGRESS"] }, parentId: null } } } },
    },
  });
  return projects.map((p) => toProjectDTO(p, p._count.tasks));
}

async function findVisible(auth: AccessClaims, id: string) {
  const project = await prisma.project.findFirst({ where: { id, space: visibleSpaceWhere(auth) } });
  if (!project) throw notFound("List");
  return project;
}

export async function get(auth: AccessClaims, id: string) {
  return toProjectDTO(await findVisible(auth, id));
}

export async function create(auth: AccessClaims, { spaceId, folderId, ...input }: CreateProjectInput) {
  const place = await resolveListPlace(auth, { spaceId, folderId });
  const position = await nextListPosition(place.spaceId, place.folderId);
  return toProjectDTO(await prisma.project.create({ data: { ...input, ...place, position } }));
}

/** Also moves the list: give a folder (its space follows), or a space with folderId null for the space's top level. */
export async function update(auth: AccessClaims, id: string, { spaceId, folderId, position, ...input }: UpdateProjectInput) {
  const existing = await findVisible(auth, id);
  let place: { spaceId: string; folderId: string | null } | undefined;
  if (spaceId !== undefined || folderId !== undefined) {
    place = await resolveListPlace(auth, {
      spaceId: spaceId ?? (folderId === null ? existing.spaceId : undefined),
      folderId: folderId === undefined ? (spaceId && spaceId !== existing.spaceId ? null : existing.folderId) : folderId,
    });
  }
  const moved = place && (place.spaceId !== existing.spaceId || place.folderId !== existing.folderId);
  const newPosition = position ?? (moved ? await nextListPosition(place!.spaceId, place!.folderId) : undefined);
  return toProjectDTO(await prisma.project.update({ where: { id }, data: { ...input, ...place, position: newPosition } }));
}

/** Throws if the list is missing, archived or hidden from the caller (null/undefined means "no list" and is allowed). */
export async function assertUsable(auth: AccessClaims, projectId: string | null | undefined) {
  if (!projectId) return;
  const project = await prisma.project.findFirst({ where: { id: projectId, archived: false, space: visibleSpaceWhere(auth) } });
  if (!project) throw new HttpError(400, "List not found", "invalid_project");
}
