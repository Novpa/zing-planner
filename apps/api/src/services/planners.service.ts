import type { z } from "zod";
import {
  PLANNER_LIST_NAME,
  type CreatePlannerInput,
  type CreateSpaceEventInput,
  type EventDTO,
  type listSpaceEventsQuerySchema,
  type PlannerDTO,
  type SpaceCalendarDTO,
  type SpaceEventDTO,
  type UpdatePlannerInput,
  type UpdateSpaceEventInput,
} from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import { broadcast } from "../lib/realtime";
import type { AccessClaims } from "../lib/tokens";
import { eventInclude, toEventDTO } from "../mappers/event.mapper";
import { plannerInclude, spaceEventInclude, toPersonalEventDTO, toPlannerDTO, toSpaceEventDTO } from "../mappers/planner.mapper";
import * as projectsService from "./projects.service";
import { findVisibleSpace, visibleSpaceWhere } from "./spaces.service";
import * as tasksService from "./tasks.service";

type ListEventsQuery = z.output<typeof listSpaceEventsQuerySchema>;

const plannersChanged = () => broadcast("planners:changed");
// Only the space id goes out: everyone refetches through the API, which checks they can see it.
const eventsChanged = (...spaceIds: string[]) => new Set(spaceIds).forEach((spaceId) => broadcast("space-events:changed", { spaceId }));

async function visibleSpaceIds(auth: AccessClaims, ids?: string[]) {
  const spaces = await prisma.space.findMany({ where: { AND: [visibleSpaceWhere(auth), ...(ids ? [{ id: { in: ids } }] : [])] }, select: { id: true } });
  return new Set(spaces.map((s) => s.id));
}

/** Every chosen space must be one you can see (hidden ones read as not found). */
async function assertVisibleSpaces(auth: AccessClaims, ids: string[]) {
  const visible = await visibleSpaceIds(auth, ids);
  if (ids.some((id) => !visible.has(id))) throw notFound("Space");
}

const canManage = (auth: AccessClaims, p: { createdById: string | null }) => auth.role !== "MEMBER" || p.createdById === auth.sub;

/** A planner you made, or one showing at least one space you can see. Others 404. */
const visiblePlannerWhere = (auth: AccessClaims) => ({
  OR: [{ createdById: auth.sub }, { spaces: { some: { space: visibleSpaceWhere(auth) } } }],
});

async function findVisiblePlanner(auth: AccessClaims, id: string) {
  const planner = await prisma.planner.findFirst({ where: { AND: [{ id }, visiblePlannerWhere(auth)] }, include: plannerInclude });
  if (!planner) throw notFound("Planner");
  return planner;
}

export async function listPlanners(auth: AccessClaims): Promise<PlannerDTO[]> {
  const [planners, visible] = await Promise.all([
    prisma.planner.findMany({ where: visiblePlannerWhere(auth), include: plannerInclude, orderBy: { updatedAt: "desc" } }),
    visibleSpaceIds(auth),
  ]);
  return planners.map((p) => toPlannerDTO(p, visible, canManage(auth, p)));
}

export async function getPlanner(auth: AccessClaims, id: string): Promise<PlannerDTO> {
  const planner = await findVisiblePlanner(auth, id);
  return toPlannerDTO(planner, await visibleSpaceIds(auth), canManage(auth, planner));
}

export async function createPlanner(auth: AccessClaims, input: CreatePlannerInput): Promise<PlannerDTO> {
  await assertVisibleSpaces(auth, input.spaceIds);
  const planner = await prisma.planner.create({
    data: {
      name: input.name,
      template: input.template,
      createdById: auth.sub,
      spaces: { create: input.spaceIds.map((spaceId, position) => ({ spaceId, position })) },
    },
    include: plannerInclude,
  });
  plannersChanged();
  return toPlannerDTO(planner, new Set(input.spaceIds), true);
}

async function findManaged(auth: AccessClaims, id: string) {
  const planner = await findVisiblePlanner(auth, id);
  if (!canManage(auth, planner)) {
    throw new HttpError(403, "Only the person who made this planner, or an admin or manager, can change it", "forbidden");
  }
  return planner;
}

export async function updatePlanner(auth: AccessClaims, id: string, input: UpdatePlannerInput): Promise<PlannerDTO> {
  const existing = await findManaged(auth, id);
  if (input.spaceIds) {
    await assertVisibleSpaces(auth, input.spaceIds);
    // Private spaces the editor can't see stay on the planner (at the end): others still use them.
    const visible = await visibleSpaceIds(auth);
    const hidden = existing.spaces.map((s) => s.space.id).filter((sid) => !visible.has(sid));
    const all = [...input.spaceIds, ...hidden];
    await prisma.$transaction([
      prisma.plannerSpace.deleteMany({ where: { plannerId: id } }),
      prisma.plannerSpace.createMany({ data: all.map((spaceId, position) => ({ plannerId: id, spaceId, position })) }),
    ]);
  }
  const planner = await prisma.planner.update({ where: { id }, data: { ...(input.name && { name: input.name }), updatedAt: new Date() }, include: plannerInclude });
  plannersChanged();
  return toPlannerDTO(planner, await visibleSpaceIds(auth), true);
}

/** The blocks stay: they belong to the spaces' calendars, which other planners may show. */
export async function deletePlanner(auth: AccessClaims, id: string) {
  await findManaged(auth, id);
  await prisma.planner.delete({ where: { id } });
  plannersChanged();
}

// ---------- Space calendars

/** The space's own blocks, plus tasks from its lists that someone scheduled on their personal calendar. */
export async function listSpaceEvents(auth: AccessClaims, { spaceIds, from, to }: ListEventsQuery): Promise<SpaceCalendarDTO> {
  const visible = [...(await visibleSpaceIds(auth, spaceIds))];
  if (!visible.length) return { events: [], taskBlocks: [] };
  // Overlap, not containment: catches blocks that start before or end after the window.
  const overlap = { startAt: { lt: to }, endAt: { gt: from } };
  const [events, taskBlocks] = await Promise.all([
    prisma.spaceEvent.findMany({ where: { spaceId: { in: visible }, ...overlap }, include: spaceEventInclude, orderBy: { startAt: "asc" } }),
    prisma.event.findMany({
      where: { task: { project: { spaceId: { in: visible } } }, ...overlap },
      include: { ...eventInclude, task: { select: { ...eventInclude.task.select, project: { select: { id: true, name: true, color: true, spaceId: true } } } } },
      orderBy: { startAt: "asc" },
    }),
  ]);
  return {
    events: events.map(toSpaceEventDTO),
    taskBlocks: taskBlocks.map((e) => {
      const { spaceId, ...project } = e.task!.project!;
      return { ...toEventDTO({ ...e, task: { ...e.task!, project } }), spaceId, readOnly: true };
    }),
  };
}

/** Shared blocks on your personal calendar: from spaces you can see, for everyone there or with you picked. */
export async function personalSpaceEvents(auth: AccessClaims, range: { from: Date; to: Date }): Promise<EventDTO[]> {
  const events = await prisma.spaceEvent.findMany({
    where: {
      space: visibleSpaceWhere(auth),
      OR: [{ everyone: true }, { attendeeIds: { has: auth.sub } }],
      startAt: { lt: range.to },
      endAt: { gt: range.from },
    },
    include: { ...spaceEventInclude, space: { select: { color: true } } },
    orderBy: { startAt: "asc" },
  });
  return events.map(toPersonalEventDTO);
}

async function findVisibleEvent(auth: AccessClaims, id: string) {
  const event = await prisma.spaceEvent.findFirst({ where: { id, space: visibleSpaceWhere(auth) } });
  if (!event) throw notFound("Block");
  return event;
}

/** The list picked (it must be in the space), or the space's "Planner" list, made on first use. */
async function blockList(auth: AccessClaims, spaceId: string, listId: string | null | undefined) {
  if (listId) {
    const list = await prisma.project.findFirst({ where: { id: listId, spaceId, archived: false }, select: { id: true } });
    if (!list) throw new HttpError(400, "Pick a list in this space", "invalid_project");
    return list.id;
  }
  const existing = await prisma.project.findFirst({ where: { spaceId, folderId: null, name: PLANNER_LIST_NAME, archived: false }, select: { id: true } });
  return existing?.id ?? (await projectsService.create(auth, { name: PLANNER_LIST_NAME, spaceId, folderId: null })).id;
}

async function assertPeople(ids: string[] | undefined) {
  if (!ids?.length) return;
  const found = await prisma.user.count({ where: { id: { in: ids }, active: true } });
  if (found !== new Set(ids).size) throw new HttpError(400, "Some people weren't found", "invalid_attendees");
}

const minutesOf = (b: { startAt: Date; endAt: Date; allDay: boolean }) =>
  b.allDay ? null : Math.min(Math.max(Math.round((b.endAt.getTime() - b.startAt.getTime()) / 60_000), 1), 24 * 60 * 7);

/** A block is a task: made in the chosen list, assigned to whoever adds it, with the block's length as its estimate. */
export async function createSpaceEvent(auth: AccessClaims, { listId, ...input }: CreateSpaceEventInput & { startAt: Date; endAt: Date }): Promise<SpaceEventDTO> {
  await findVisibleSpace(auth, input.spaceId);
  await assertPeople(input.attendeeIds);
  const projectId = await blockList(auth, input.spaceId, listId);
  const allDay = input.allDay ?? false;
  const task = await tasksService.create(auth, {
    title: input.title,
    description: input.description?.trim() || null,
    projectId,
    assigneeId: auth.sub,
    estimateMin: minutesOf({ ...input, allDay }),
  });
  const event = await prisma.spaceEvent.create({
    data: {
      spaceId: input.spaceId,
      taskId: task.id,
      title: input.title,
      description: input.description?.trim() || null,
      startAt: input.startAt,
      endAt: input.endAt,
      allDay,
      color: input.color ?? null,
      everyone: input.everyone ?? true,
      attendeeIds: input.everyone === false ? [...new Set(input.attendeeIds ?? [])] : [],
      createdById: auth.sub,
      updatedById: auth.sub,
    },
    include: spaceEventInclude,
  });
  eventsChanged(event.spaceId);
  return toSpaceEventDTO(event);
}

export async function updateSpaceEvent(auth: AccessClaims, id: string, input: UpdateSpaceEventInput & { startAt?: Date; endAt?: Date }): Promise<SpaceEventDTO> {
  const existing = await findVisibleEvent(auth, id);
  // Validate the merged range: a PATCH may move only one end.
  if ((input.endAt ?? existing.endAt) <= (input.startAt ?? existing.startAt)) throw new HttpError(400, "End must be after start", "invalid_range");
  await assertPeople(input.attendeeIds);
  const everyone = input.everyone ?? existing.everyone;
  const event = await prisma.spaceEvent.update({
    where: { id },
    data: {
      ...input,
      ...(input.description !== undefined && { description: input.description?.trim() || null }),
      ...(everyone && { attendeeIds: [] }),
      ...(input.attendeeIds && !everyone && { attendeeIds: [...new Set(input.attendeeIds)] }),
      updatedById: auth.sub,
    },
    include: spaceEventInclude,
  });
  // The block is the task: keep its name the same.
  if (input.title && event.taskId && event.task?.title !== input.title) {
    await prisma.task.update({ where: { id: event.taskId }, data: { title: input.title } });
    event.task!.title = input.title;
  }
  eventsChanged(event.spaceId);
  return toSpaceEventDTO(event);
}

/** Takes the block off the calendars; its task stays in its list. */
export async function deleteSpaceEvent(auth: AccessClaims, id: string) {
  const event = await findVisibleEvent(auth, id);
  await prisma.spaceEvent.delete({ where: { id } });
  eventsChanged(event.spaceId);
}
