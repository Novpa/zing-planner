import type { z } from "zod";
import type { CreateEventInput, EventDTO, listEventsQuerySchema, Repeat, SeriesScope, UpdateEventInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import { eventInclude, toBusyDTO, toEventDTO, type EventWithRelations } from "../mappers/event.mapper";
import * as tasksService from "./tasks.service";
import * as remindersService from "./reminders.service";
import { queueGoogleJob } from "./google-calendar.service";
import { activeCompany, hasFeature } from "./companies.service";
import * as plannersService from "./planners.service";
import * as seriesService from "./event-series.service";

type ListQuery = z.output<typeof listEventsQuerySchema>;

/** Everyone sees their own calendar; managers and admins can also view (not edit) teammates'. */
export async function list(auth: AccessClaims, { from, to, userId, team }: ListQuery): Promise<EventDTO[]> {
  const ownerId = userId ?? auth.sub;
  if ((team || ownerId !== auth.sub) && auth.role === "MEMBER") {
    throw new HttpError(403, "You can only view your own calendar", "forbidden");
  }
  // Repeating blocks are made ahead; looking further ahead makes the rest of them.
  if (!team) await seriesService.ensureUntil(ownerId, to);
  const events = await prisma.event.findMany({
    // Overlap, not containment: catches events that start before or end after the window.
    where: {
      ...(team ? { owner: { active: true } } : { ownerId }),
      startAt: { lt: to },
      endAt: { gt: from },
    },
    include: eventInclude,
    orderBy: { startAt: "asc" },
  });
  const own = await maskOthers(auth, events);
  // Your own calendar also shows the shared blocks of your spaces (Templates › planners).
  if (team || ownerId !== auth.sub || !hasFeature(await activeCompany(auth.companyId), "templates")) return own;
  const shared = await plannersService.personalSpaceEvents(auth, { from, to });
  return [...own, ...shared].sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/**
 * Privacy for team viewing: your own blocks are shown in full. Other people's Google events (often
 * personal, e.g. "Doctor") and blocks for tasks you can't see (private spaces) only show as "Busy".
 */
async function maskOthers(auth: AccessClaims, events: EventWithRelations[]): Promise<EventDTO[]> {
  const taskIds = events.filter((e) => e.ownerId !== auth.sub && e.taskId).map((e) => e.taskId!);
  const visibleTasks = taskIds.length
    ? new Set((await prisma.task.findMany({ where: { AND: [{ id: { in: taskIds } }, tasksService.visibleWhere(auth)] }, select: { id: true } })).map((t) => t.id))
    : new Set<string>();
  return events.map((e) => {
    if (e.ownerId === auth.sub) return toEventDTO(e);
    if (e.source === "google" || (e.taskId && !visibleTasks.has(e.taskId))) return toBusyDTO(e);
    return toEventDTO(e);
  });
}

async function findOwned(auth: AccessClaims, id: string) {
  const event = await prisma.event.findFirst({ where: { id, ownerId: auth.sub } });
  if (!event) throw notFound("Event");
  return event;
}

/** Meetings imported from Google are edited there (changing them may affect other people's invitations). */
function assertEditable(event: { source: string }) {
  if (event.source === "google") throw new HttpError(409, "This event comes from Google Calendar. Change it there.", "external_event");
}

/** "Add to list": a block becomes planned work, i.e. a task in that list, scheduled by this block. */
async function taskFromBlock(auth: AccessClaims, listId: string, block: { title: string; description?: string | null; startAt: Date; endAt: Date; allDay: boolean }) {
  const minutes = Math.round((block.endAt.getTime() - block.startAt.getTime()) / 60_000);
  const task = await tasksService.create(auth, {
    title: block.title,
    description: block.description || null,
    projectId: listId,
    assigneeId: auth.sub,
    estimateMin: block.allDay ? null : Math.min(Math.max(minutes, 1), 24 * 60 * 7),
  });
  return task.id;
}

export async function create(auth: AccessClaims, { listId, repeat, ...input }: CreateEventInput & { startAt: Date; endAt: Date; repeat?: Repeat | null }) {
  let title = input.title;
  if (input.taskId) {
    const task = await tasksService.findVisible(auth, input.taskId);
    title ??= task.title;
  } else if (listId) {
    input.taskId = await taskFromBlock(auth, listId, { title: title!, description: input.description, startAt: input.startAt, endAt: input.endAt, allDay: input.allDay ?? false });
  }
  if (repeat) {
    return seriesService.createSeries(
      auth,
      {
        title: title!,
        description: input.description?.trim() || null,
        color: input.color ?? null,
        taskId: input.taskId ?? null,
        startAt: input.startAt,
        endAt: input.endAt,
        allDay: input.allDay ?? false,
      },
      repeat,
    );
  }
  const event = await prisma.event.create({
    data: {
      title: title!,
      description: input.description?.trim() || null,
      startAt: input.startAt,
      endAt: input.endAt,
      allDay: input.allDay ?? false,
      color: input.color ?? null,
      taskId: input.taskId ?? null,
      ownerId: auth.sub,
    },
    include: eventInclude,
  });
  await remindersService.syncEventReminder(event);
  await queueGoogleJob({ type: "push", eventId: event.id });
  return toEventDTO(event);
}

export async function update(
  auth: AccessClaims,
  id: string,
  { listId, repeat, scope = "this", ...input }: UpdateEventInput & { startAt?: Date; endAt?: Date; repeat?: Repeat | null; scope?: SeriesScope },
) {
  const existing = await findOwned(auth, id);
  assertEditable(existing);
  // A block of a series, changed beyond itself (or its repeat rule changed: that's never just one block).
  if (existing.seriesId && (scope !== "this" || repeat !== undefined)) {
    if (input.endAt ?? input.startAt) {
      if ((input.endAt ?? existing.endAt) <= (input.startAt ?? existing.startAt)) throw new HttpError(400, "End must be after start", "invalid_range");
    }
    if (input.taskId) await tasksService.findVisible(auth, input.taskId);
    const changes = { ...input, ...(input.description !== undefined && { description: input.description?.trim() || null }), repeat };
    return seriesService.updateSeries(auth, existing, changes, scope === "this" ? "following" : scope);
  }
  // A plain block that starts repeating: it becomes the first block of a new series.
  if (!existing.seriesId && repeat) {
    const startAt = input.startAt ?? existing.startAt;
    const endAt = input.endAt ?? existing.endAt;
    if (endAt <= startAt) throw new HttpError(400, "End must be after start", "invalid_range");
    const dto = await seriesService.createSeries(
      auth,
      {
        title: input.title ?? existing.title,
        description: input.description !== undefined ? input.description?.trim() || null : existing.description,
        color: input.color !== undefined ? input.color : existing.color,
        taskId: input.taskId !== undefined ? input.taskId : existing.taskId,
        startAt,
        endAt,
        allDay: input.allDay ?? existing.allDay,
      },
      repeat,
    );
    await remove(auth, id);
    return dto;
  }
  // Validate the merged range: a PATCH may move only one end.
  const startAt = input.startAt ?? existing.startAt;
  const endAt = input.endAt ?? existing.endAt;
  if (endAt <= startAt) throw new HttpError(400, "End must be after start", "invalid_range");
  if (input.taskId) await tasksService.findVisible(auth, input.taskId);
  if (listId && !input.taskId && !existing.taskId) {
    const allDay = input.allDay ?? existing.allDay;
    input.taskId = await taskFromBlock(auth, listId, { title: input.title ?? existing.title, description: input.description ?? existing.description, startAt, endAt, allDay });
  }

  const data = { ...input, ...(input.description !== undefined && { description: input.description?.trim() || null }) };
  const event = await prisma.event.update({ where: { id }, data, include: eventInclude });
  await remindersService.syncEventReminder(event);
  await queueGoogleJob({ type: "push", eventId: event.id });
  return toEventDTO(event);
}

export async function remove(auth: AccessClaims, id: string, scope: SeriesScope = "this") {
  const event = await findOwned(auth, id);
  assertEditable(event);
  if (event.seriesId && scope !== "this") return seriesService.deleteFromSeries(auth, event, scope);
  await prisma.event.delete({ where: { id } });
  await remindersService.clearReminders("EVENT_START", id);
  if (event.externalId) await queueGoogleJob({ type: "delete", ownerId: event.ownerId, externalId: event.externalId });
}
