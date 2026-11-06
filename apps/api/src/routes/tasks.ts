import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { createTaskSchema, listTasksQuerySchema, updateTaskSchema } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, parse } from "../lib/http";
import {
  assertAssignable,
  assertProjectExists,
  findVisibleTask,
  taskInclude,
  toTaskDTO,
  visibleTasksWhere,
} from "../lib/tasks";
import { requireAuth } from "../middleware/auth";

const idParams = z.object({ id: z.string().min(1) });
const POSITION_GAP = 1024;

export const tasksRouter = Router();
tasksRouter.use(requireAuth);

tasksRouter.get("/", async (req, res) => {
  const query = parse(listTasksQuerySchema, req.query);
  const auth = req.auth!;
  const filters: Prisma.TaskWhereInput = {
    parentId: query.parentId ?? null,
    ...(query.assigneeId && { assigneeId: query.assigneeId === "me" ? auth.sub : query.assigneeId }),
    ...(query.projectId && { projectId: query.projectId === "none" ? null : query.projectId }),
    ...(query.status && { status: { in: query.status } }),
    ...((query.dueFrom || query.dueTo) && { dueAt: { gte: query.dueFrom, lt: query.dueTo } }),
    ...(query.q && { title: { contains: query.q, mode: "insensitive" as const } }),
  };
  const tasks = await prisma.task.findMany({
    where: { AND: [visibleTasksWhere(auth), filters] },
    include: taskInclude,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    take: 500,
  });
  res.json({ tasks: tasks.map(toTaskDTO) });
});

tasksRouter.get("/:id", async (req, res) => {
  const { id } = parse(idParams, req.params);
  await findVisibleTask(id, req.auth!);
  const task = await prisma.task.findUniqueOrThrow({ where: { id }, include: taskInclude });
  const subtasks = await prisma.task.findMany({
    where: { parentId: id },
    include: taskInclude,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  res.json({ task: { ...toTaskDTO(task), subtasks: subtasks.map(toTaskDTO) } });
});

tasksRouter.post("/", async (req, res) => {
  const input = parse(createTaskSchema, req.body);
  const auth = req.auth!;

  let projectId = input.projectId ?? null;
  if (input.parentId) {
    const parent = await findVisibleTask(input.parentId, auth);
    if (parent.parentId) throw new HttpError(400, "Subtasks can't have their own subtasks", "nested_subtask");
    projectId = parent.projectId; // subtasks always live in their parent's project
  } else {
    await assertProjectExists(projectId);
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
    include: taskInclude,
  });
  res.status(201).json({ task: toTaskDTO(task) });
});

tasksRouter.patch("/:id", async (req, res) => {
  const { id } = parse(idParams, req.params);
  const input = parse(updateTaskSchema, req.body);
  const existing = await findVisibleTask(id, req.auth!);

  if (input.projectId !== undefined && !existing.parentId) await assertProjectExists(input.projectId);
  if (input.assigneeId !== undefined) await assertAssignable(input.assigneeId);

  const data: Prisma.TaskUncheckedUpdateInput = { ...input };
  if (existing.parentId) delete data.projectId; // follows parent
  if (input.dueAt === null) data.dueHasTime = false;
  if (input.status && input.status !== existing.status) {
    data.completedAt = input.status === "DONE" ? new Date() : null;
  }

  const task = await prisma.$transaction(async (tx) => {
    const updated = await tx.task.update({ where: { id }, data, include: taskInclude });
    // Moving a parent to another project carries its subtasks along.
    if (input.projectId !== undefined && !existing.parentId) {
      await tx.task.updateMany({ where: { parentId: id }, data: { projectId: input.projectId } });
    }
    return updated;
  });
  res.json({ task: toTaskDTO(task) });
});

tasksRouter.delete("/:id", async (req, res) => {
  const { id } = parse(idParams, req.params);
  const auth = req.auth!;
  const task = await findVisibleTask(id, auth);
  if (auth.role === "MEMBER" && task.creatorId !== auth.sub) {
    throw new HttpError(403, "Only the creator or a manager can delete this task", "forbidden");
  }
  await prisma.task.delete({ where: { id } });
  res.status(204).end();
});
