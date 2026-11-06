import type { Prisma } from "@prisma/client";
import type { TaskDTO } from "@orbit/shared";
import { toPublicUser } from "./user.mapper";

/** Relations every task response needs; use with `include` when querying tasks. */
export const taskInclude = {
  project: { select: { id: true, name: true, color: true } },
  assignee: true,
  subtasks: { select: { status: true } },
} satisfies Prisma.TaskInclude;

export type TaskWithRelations = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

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
