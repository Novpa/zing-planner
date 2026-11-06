import type { Prisma } from "@prisma/client";
import type { TaskDTO } from "@orbit/shared";
import { toPublicUser } from "./user.mapper";

/** Relations every task response needs; use with `include` when querying tasks. A function because "upcoming" depends on now. */
export const taskInclude = () =>
  ({
    project: { select: { id: true, name: true, color: true } },
    assignee: true,
    subtasks: { select: { status: true } },
    events: {
      where: { endAt: { gt: new Date() } },
      orderBy: { startAt: "asc" },
      take: 1,
      select: { id: true, startAt: true, endAt: true },
    },
  }) satisfies Prisma.TaskInclude;

export type TaskWithRelations = Prisma.TaskGetPayload<{ include: ReturnType<typeof taskInclude> }>;

export function toTaskDTO(task: TaskWithRelations, trackedMin = 0): TaskDTO {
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
    trackedMin,
    nextBlock: task.events[0]
      ? { eventId: task.events[0].id, startAt: task.events[0].startAt.toISOString(), endAt: task.events[0].endAt.toISOString() }
      : null,
  };
}
