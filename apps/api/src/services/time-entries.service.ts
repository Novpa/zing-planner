import { Prisma } from "@prisma/client";
import type { z } from "zod";
import type {
  createTimeEntrySchema,
  listTimeEntriesQuerySchema,
  StartTimerInput,
  TimeEntryDTO,
  TimeSuggestionDTO,
  updateTimeEntrySchema,
} from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import { minutesBetween, timeEntryInclude, toTimeEntryDTO } from "../mappers/time-entry.mapper";
import * as tasksService from "./tasks.service";
import { emitToUser } from "../lib/realtime";

type ListQuery = z.output<typeof listTimeEntriesQuerySchema>;
type CreateInput = z.output<typeof createTimeEntrySchema>;
type UpdateInput = z.output<typeof updateTimeEntrySchema>;

const SUGGESTION_LOOKBACK_DAYS = 7;
/** If you already tracked at least this share of an event's time, don't suggest logging it. */
const COVERED_RATIO = 0.5;

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

export async function getCurrent(auth: AccessClaims): Promise<TimeEntryDTO | null> {
  const entry = await prisma.timeEntry.findFirst({ where: { userId: auth.sub, endedAt: null }, include: timeEntryInclude });
  return entry && toTimeEntryDTO(entry);
}

/** Starts a timer, stopping any running one first (switching tasks is one click). */
export async function start(auth: AccessClaims, { taskId, note }: StartTimerInput): Promise<TimeEntryDTO> {
  const task = taskId ? await tasksService.findVisible(auth, taskId) : null;
  const now = new Date();
  try {
    const entry = await prisma.$transaction(async (tx) => {
      await tx.timeEntry.updateMany({ where: { userId: auth.sub, endedAt: null }, data: { endedAt: now } });
      // Working on it means it's in progress.
      if (task?.status === "TODO") await tx.task.update({ where: { id: task.id }, data: { status: "IN_PROGRESS" } });
      return tx.timeEntry.create({
        data: { userId: auth.sub, taskId: task?.id ?? null, note: note ?? null, startedAt: now, source: "TIMER" },
        include: timeEntryInclude,
      });
    });
    emitToUser(auth.sub, "timer:changed"); // other tabs/devices update instantly
    return toTimeEntryDTO(entry);
  } catch (err) {
    // The DB allows one running timer per user; a concurrent start lost the race.
    if (isUniqueViolation(err)) throw new HttpError(409, "A timer is already running", "timer_running");
    throw err;
  }
}

export async function stop(auth: AccessClaims): Promise<TimeEntryDTO | null> {
  const running = await prisma.timeEntry.findFirst({ where: { userId: auth.sub, endedAt: null } });
  if (!running) return null;
  const entry = await prisma.timeEntry.update({ where: { id: running.id }, data: { endedAt: new Date() }, include: timeEntryInclude });
  emitToUser(auth.sub, "timer:changed");
  return toTimeEntryDTO(entry);
}

export async function list(auth: AccessClaims, { from, to, taskId, userId }: ListQuery): Promise<TimeEntryDTO[]> {
  const where: Prisma.TimeEntryWhereInput = {};
  if (taskId) {
    // Anyone who can see a task can see the time logged on it.
    await tasksService.findVisible(auth, taskId);
    where.taskId = taskId;
    if (userId) where.userId = userId;
  } else {
    const ownerId = userId ?? auth.sub;
    if (ownerId !== auth.sub && auth.role === "MEMBER") throw new HttpError(403, "You can only view your own time", "forbidden");
    where.userId = ownerId;
  }
  if (from && to) {
    // Overlap with the window; a running entry counts as ending now.
    where.startedAt = { lt: to };
    where.OR = [{ endedAt: null }, { endedAt: { gt: from } }];
  }
  const entries = await prisma.timeEntry.findMany({ where, include: timeEntryInclude, orderBy: { startedAt: "desc" }, take: 1000 });
  return entries.map(toTimeEntryDTO);
}

/** Logs a finished block of time. With an eventId it's a calendar log; otherwise manual. */
export async function create(auth: AccessClaims, input: CreateInput) {
  let taskId = input.taskId ?? null;
  if (input.eventId) {
    const event = await prisma.event.findFirst({ where: { id: input.eventId, ownerId: auth.sub } });
    if (!event) throw notFound("Event");
    const already = await prisma.timeEntry.findFirst({ where: { userId: auth.sub, eventId: event.id } });
    if (already) throw new HttpError(409, "Time for this event is already logged", "already_logged");
    taskId = input.taskId === undefined ? event.taskId : taskId;
  }
  if (taskId) await tasksService.findVisible(auth, taskId);

  const entry = await prisma.timeEntry.create({
    data: {
      userId: auth.sub,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      taskId,
      eventId: input.eventId ?? null,
      note: input.note ?? null,
      source: input.eventId ? "CALENDAR" : "MANUAL",
    },
    include: timeEntryInclude,
  });
  return toTimeEntryDTO(entry);
}

async function findOwned(auth: AccessClaims, id: string) {
  const entry = await prisma.timeEntry.findFirst({ where: { id, userId: auth.sub } });
  if (!entry) throw notFound("Time entry");
  return entry;
}

export async function update(auth: AccessClaims, id: string, input: UpdateInput) {
  const existing = await findOwned(auth, id);
  const startedAt = input.startedAt ?? existing.startedAt;
  const endedAt = input.endedAt ?? existing.endedAt;
  if (endedAt && endedAt <= startedAt) throw new HttpError(400, "End must be after start", "invalid_range");
  if (!endedAt && input.endedAt === undefined && startedAt > new Date()) {
    throw new HttpError(400, "A running timer can't start in the future", "invalid_range");
  }
  if (input.taskId) await tasksService.findVisible(auth, input.taskId);

  const entry = await prisma.timeEntry.update({ where: { id }, data: input, include: timeEntryInclude });
  return toTimeEntryDTO(entry);
}

export async function remove(auth: AccessClaims, id: string) {
  await findOwned(auth, id);
  await prisma.timeEntry.delete({ where: { id } });
}

/** Recently finished calendar blocks you haven't logged (or mostly tracked with the timer) yet. */
export async function suggestions(auth: AccessClaims): Promise<TimeSuggestionDTO[]> {
  const now = new Date();
  const since = new Date(now.getTime() - SUGGESTION_LOOKBACK_DAYS * 86_400_000);
  const events = await prisma.event.findMany({
    where: {
      ownerId: auth.sub,
      allDay: false,
      logDismissedAt: null,
      endAt: { gt: since, lte: now },
      timeEntries: { none: { userId: auth.sub } },
    },
    include: { task: { select: { id: true, title: true, project: { select: { id: true, name: true, color: true } } } } },
    orderBy: { startAt: "desc" },
    take: 50,
  });
  if (!events.length) return [];

  const entries = await prisma.timeEntry.findMany({
    where: { userId: auth.sub, startedAt: { lt: now }, OR: [{ endedAt: null }, { endedAt: { gt: since } }] },
    select: { startedAt: true, endedAt: true },
  });
  const trackedDuring = (start: Date, end: Date) =>
    entries.reduce((ms, e) => {
      const overlap = Math.min(end.getTime(), (e.endedAt ?? now).getTime()) - Math.max(start.getTime(), e.startedAt.getTime());
      return ms + Math.max(0, overlap);
    }, 0);

  return events
    .filter((e) => trackedDuring(e.startAt, e.endAt) < (e.endAt.getTime() - e.startAt.getTime()) * COVERED_RATIO)
    .slice(0, 20)
    .map((e) => ({
      eventId: e.id,
      title: e.title,
      startAt: e.startAt.toISOString(),
      endAt: e.endAt.toISOString(),
      durationMin: minutesBetween(e.startAt, e.endAt),
      task: e.task,
    }));
}

export async function dismissSuggestion(auth: AccessClaims, eventId: string) {
  const event = await prisma.event.findFirst({ where: { id: eventId, ownerId: auth.sub } });
  if (!event) throw notFound("Event");
  await prisma.event.update({ where: { id: eventId }, data: { logDismissedAt: new Date() } });
}
