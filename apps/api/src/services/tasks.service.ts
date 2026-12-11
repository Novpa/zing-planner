import { Prisma } from "@prisma/client";
import type { z } from "zod";
import type { CreateTaskInput, listTasksQuerySchema, TaskDetailDTO, TaskDTO, UpdateTaskInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import { taskInclude, toTaskDTO, type TaskWithRelations } from "../mappers/task.mapper";
import * as projectsService from "./projects.service";
import { visibleSpaceWhere } from "./spaces.service";
import * as remindersService from "./reminders.service";
import { notify } from "./notifications.service";
import { taskAssignedEmail } from "../emails/templates";

type ListQuery = z.output<typeof listTasksQuerySchema>;

const POSITION_GAP = 1024;
const LIST_LIMIT = 500;
const orderBy = [{ position: "asc" }, { createdAt: "asc" }] satisfies Prisma.TaskOrderByWithRelationInput[];

/**
 * Everyone sees tasks assigned to or created by them, and every task in a list in a space they can see
 * (public spaces, or private ones they're a member of; admins included, private means private).
 * Tasks outside any list are personal: admins and managers see them all, members only their own
 * (and their teams' lists).
 */
export function visibleWhere(auth: AccessClaims): Prisma.TaskWhereInput {
  return {
    OR: [
      { assigneeId: auth.sub },
      { creatorId: auth.sub },
      { project: { space: visibleSpaceWhere(auth) } },
      ...(auth.role === "MEMBER" ? [{ project: { team: { members: { some: { userId: auth.sub } } } } }] : [{ projectId: null }]),
    ],
  };
}

/** Loads a task the caller can see, or 404s (never 403, so hidden tasks don't leak their existence). */
export async function findVisible(auth: AccessClaims, id: string) {
  const task = await prisma.task.findFirst({ where: { AND: [{ id }, visibleWhere(auth)] } });
  if (!task) throw notFound("Task");
  return task;
}

/** Total tracked minutes per task (running timers count up to now). */
export async function trackedMinutesByTask(taskIds: string[]): Promise<Map<string, number>> {
  if (!taskIds.length) return new Map();
  const rows = await prisma.$queryRaw<{ taskId: string; minutes: number }[]>`
    SELECT "taskId",
           FLOOR(SUM(EXTRACT(EPOCH FROM (COALESCE("endedAt", NOW()) - "startedAt"))) / 60)::int AS minutes
    FROM "TimeEntry"
    WHERE "taskId" IN (${Prisma.join(taskIds)})
    GROUP BY "taskId"`;
  return new Map(rows.map((r) => [r.taskId, r.minutes]));
}

async function withTracked(tasks: TaskWithRelations[]): Promise<TaskDTO[]> {
  const tracked = await trackedMinutesByTask(tasks.map((t) => t.id));
  return tasks.map((t) => toTaskDTO(t, tracked.get(t.id) ?? 0));
}

/** Last "assigned to you" email per task and person: reassigning back and forth mails once, the bell still updates. */
const recentAssignEmails = new Map<string, number>();
const ASSIGN_EMAIL_COOLDOWN_MS = 10 * 60_000;

/** Tell someone a task was handed to them (never for self-assignment). */
async function notifyAssigned(auth: AccessClaims, task: { id: string; title: string; assigneeId: string | null }) {
  if (!task.assigneeId || task.assigneeId === auth.sub) return;
  const actor = await prisma.user.findUnique({ where: { id: auth.sub }, select: { name: true } });
  const byName = actor?.name ?? "A teammate";
  const key = `${task.id}:${task.assigneeId}`;
  const emailNow = Date.now() - (recentAssignEmails.get(key) ?? 0) >= ASSIGN_EMAIL_COOLDOWN_MS;
  if (emailNow) recentAssignEmails.set(key, Date.now());
  await notify(task.assigneeId, "task.assigned", { taskId: task.id, title: task.title, byName }, emailNow ? taskAssignedEmail({ title: task.title, byName, taskId: task.id }) : undefined);
}

async function assertAssignable(assigneeId: string | null | undefined) {
  if (!assigneeId) return;
  const user = await prisma.user.findFirst({ where: { id: assigneeId, active: true } });
  if (!user) throw new HttpError(400, "Assignee not found", "invalid_assignee");
}

export async function list(auth: AccessClaims, query: ListQuery): Promise<TaskDTO[]> {
  const filters: Prisma.TaskWhereInput = {
    parentId: query.parentId ?? null,
    ...(query.assigneeId && { assigneeId: query.assigneeId === "me" ? auth.sub : query.assigneeId }),
    ...(query.projectId && { projectId: query.projectId === "none" ? null : query.projectId }),
    ...(query.spaceId && { project: { spaceId: query.spaceId } }),
    ...(query.status && { status: { in: query.status } }),
    ...((query.dueFrom || query.dueTo) && { dueAt: { gte: query.dueFrom, lt: query.dueTo } }),
    ...(query.q && { title: { contains: query.q, mode: "insensitive" as const } }),
    ...(query.unscheduled && { events: { none: { endAt: { gt: new Date() } } }, spaceEvents: { none: { endAt: { gt: new Date() } } } }),
  };
  const tasks = await prisma.task.findMany({
    where: { AND: [visibleWhere(auth), filters] },
    include: taskInclude(),
    orderBy,
    take: LIST_LIMIT,
  });
  return withTracked(tasks);
}

export async function getDetail(auth: AccessClaims, id: string): Promise<TaskDetailDTO> {
  await findVisible(auth, id);
  const [task, subtasks] = await Promise.all([
    prisma.task.findUniqueOrThrow({ where: { id }, include: taskInclude() }),
    prisma.task.findMany({ where: { parentId: id }, include: taskInclude(), orderBy }),
  ]);
  const [self, ...subs] = await withTracked([task, ...subtasks]);
  return { ...self, subtasks: subs };
}

export async function create(auth: AccessClaims, input: CreateTaskInput): Promise<TaskDTO> {
  let projectId = input.projectId ?? null;
  if (input.parentId) {
    const parent = await findVisible(auth, input.parentId);
    if (parent.parentId) throw new HttpError(400, "Subtasks can't have their own subtasks", "nested_subtask");
    projectId = parent.projectId; // subtasks always live in their parent's project
  } else {
    await projectsService.assertUsable(auth, projectId);
  }
  await assertAssignable(input.assigneeId);

  const status = input.status ?? "TODO";
  const last = await prisma.task.findFirst({
    where: { parentId: input.parentId ?? null, status },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  const task = await prisma.task.create({
    data: {
      title: input.title,
      description: input.description ?? null,
      status,
      priority: input.priority,
      dueAt: input.dueAt ?? null,
      dueHasTime: input.dueAt ? (input.dueHasTime ?? false) : false,
      estimateMin: input.estimateMin ?? null,
      projectId,
      // Tasks without an explicit assignee belong to whoever created them.
      assigneeId: input.assigneeId === undefined ? auth.sub : input.assigneeId,
      parentId: input.parentId ?? null,
      creatorId: auth.sub,
      position: (last?.position ?? 0) + POSITION_GAP,
      completedAt: status === "DONE" ? new Date() : null,
    },
    include: taskInclude(),
  });
  await remindersService.syncTaskReminder(task);
  await notifyAssigned(auth, task);
  return toTaskDTO(task, 0);
}

export async function update(auth: AccessClaims, id: string, input: UpdateTaskInput): Promise<TaskDTO> {
  const existing = await findVisible(auth, id);
  const isSubtask = !!existing.parentId;

  if (input.projectId !== undefined && !isSubtask) await projectsService.assertUsable(auth, input.projectId);
  if (input.assigneeId !== undefined) await assertAssignable(input.assigneeId);

  const data: Prisma.TaskUncheckedUpdateInput = { ...input };
  if (isSubtask) delete data.projectId; // follows parent
  if (input.dueAt === null) data.dueHasTime = false;
  if (input.status && input.status !== existing.status) {
    data.completedAt = input.status === "DONE" ? new Date() : null;
  }

  const task = await prisma.$transaction(async (tx) => {
    const updated = await tx.task.update({ where: { id }, data, include: taskInclude() });
    // Moving a parent to another project carries its subtasks along.
    if (input.projectId !== undefined && !isSubtask) {
      await tx.task.updateMany({ where: { parentId: id }, data: { projectId: input.projectId } });
    }
    return updated;
  });
  await remindersService.syncTaskReminder(task);
  if (input.assigneeId !== undefined && input.assigneeId !== existing.assigneeId) await notifyAssigned(auth, task);
  return (await withTracked([task]))[0];
}

export async function remove(auth: AccessClaims, id: string) {
  const task = await findVisible(auth, id);
  if (auth.role === "MEMBER" && task.creatorId !== auth.sub) {
    throw new HttpError(403, "Only the creator or a manager can delete this task", "forbidden");
  }
  const subtaskIds = (await prisma.task.findMany({ where: { parentId: id }, select: { id: true } })).map((t) => t.id);
  await prisma.task.delete({ where: { id } });
  await prisma.reminder.deleteMany({ where: { kind: "TASK_DUE", targetId: { in: [id, ...subtaskIds] } } });
}
