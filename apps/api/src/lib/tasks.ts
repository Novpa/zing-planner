import type { Prisma } from "@prisma/client";
import type { TaskDTO } from "@orbit/shared";
import { prisma } from "./prisma";
import { HttpError } from "./http";
import { toPublicUser } from "./users";
import type { AccessClaims } from "./tokens";

export const taskInclude = {
  project: { select: { id: true, name: true, color: true } },
  assignee: true,
  subtasks: { select: { status: true } },
} satisfies Prisma.TaskInclude;

type TaskWithRelations = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

export function toTaskDTO(task: TaskWithRelations): TaskDTO {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    dueAt: task.dueAt?.toISOString() ?? null,
    dueHasTime: task.dueHasTime,
    estimateMin: task.estimateMin,
    position: task.position,
    projectId: task.projectId,
    project: task.project,
    assigneeId: task.assigneeId,
    assignee: task.assignee ? toPublicUser(task.assignee) : null,
    creatorId: task.creatorId,
    parentId: task.parentId,
    completedAt: task.completedAt?.toISOString() ?? null,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    subtaskCount: {
      total: task.subtasks.length,
      done: task.subtasks.filter((s) => s.status === "DONE").length,
    },
  };
}

/**
 * Managers and admins see every task. Members see tasks assigned to or created by them,
 * plus every task in a project owned by a team they belong to.
 */
export function visibleTasksWhere(auth: AccessClaims): Prisma.TaskWhereInput {
  if (auth.role !== "MEMBER") return {};
  return {
    OR: [
      { assigneeId: auth.sub },
      { creatorId: auth.sub },
      { project: { team: { members: { some: { userId: auth.sub } } } } },
    ],
  };
}

export async function findVisibleTask(id: string, auth: AccessClaims) {
  const task = await prisma.task.findFirst({ where: { AND: [{ id }, visibleTasksWhere(auth)] } });
  if (!task) throw new HttpError(404, "Task not found", "not_found");
  return task;
}

export async function assertAssignable(assigneeId: string | null | undefined) {
  if (!assigneeId) return;
  const user = await prisma.user.findFirst({ where: { id: assigneeId, active: true } });
  if (!user) throw new HttpError(400, "Assignee not found", "invalid_assignee");
}

export async function assertProjectExists(projectId: string | null | undefined) {
  if (!projectId) return;
  const project = await prisma.project.findFirst({ where: { id: projectId, archived: false } });
  if (!project) throw new HttpError(400, "Project not found", "invalid_project");
}
