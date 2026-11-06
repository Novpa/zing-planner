import type { CreateProjectInput, UpdateProjectInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import { toProjectDTO } from "../mappers/project.mapper";

export async function list({ includeArchived }: { includeArchived: boolean }) {
  const projects = await prisma.project.findMany({
    where: includeArchived ? {} : { archived: false },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { tasks: { where: { status: { in: ["TODO", "IN_PROGRESS"] }, parentId: null } } } },
    },
  });
  return projects.map((p) => toProjectDTO(p, p._count.tasks));
}

export async function create(input: CreateProjectInput) {
  return toProjectDTO(await prisma.project.create({ data: input }));
}

export async function update(id: string, input: UpdateProjectInput) {
  if (!(await prisma.project.findUnique({ where: { id } }))) throw notFound("Project");
  return toProjectDTO(await prisma.project.update({ where: { id }, data: input }));
}

/** Throws if the project is missing or archived (null/undefined means "no project" and is allowed). */
export async function assertUsable(projectId: string | null | undefined) {
  if (!projectId) return;
  const project = await prisma.project.findFirst({ where: { id: projectId, archived: false } });
  if (!project) throw new HttpError(400, "Project not found", "invalid_project");
}
