import { TZDate } from "@date-fns/tz";
import { addDays } from "date-fns";
import type { Event, EventSeries, Prisma } from "@prisma/client";
import { repeatSchema, type EventDTO, type Repeat, type SeriesScope } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { notFound } from "../lib/http";
import { finishedBy, occurrences } from "../lib/repeat";
import { asCompany, asSystem } from "../lib/tenant";
import type { AccessClaims } from "../lib/tokens";
import { eventInclude, toEventDTO } from "../mappers/event.mapper";
import * as remindersService from "./reminders.service";
import { queueGoogleJob } from "./google-calendar.service";

/**
 * Repeating blocks. A series' blocks are real events (each with its own reminder and Google copy, and
 * each changeable on its own), made about six months ahead and topped up as time passes or when
 * someone looks further ahead. Changing "this and following" ends the series there and starts a new one.
 */

const HORIZON_DAYS = 183;
/** Looking further ahead than this on the calendar doesn't make more blocks (keeps a daily series in check). */
const LOOKAHEAD_MAX_DAYS = 2 * 366;
/** Far-off date for a series that has made all its blocks. */
const DONE = new Date("9999-01-01T00:00:00Z");

const horizon = () => addDays(new Date(), HORIZON_DAYS);
const repeatOf = (s: Pick<EventSeries, "repeat">): Repeat => repeatSchema.parse(s.repeat);

async function timezoneOf(userId: string) {
  const tz = (await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }))?.timezone ?? "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** A block's end: all-day blocks by calendar days (DST-proof), timed ones by minutes. */
function endOf(start: Date, s: Pick<EventSeries, "allDay" | "durationMin" | "timezone">) {
  return s.allDay ? new Date(addDays(new TZDate(start.getTime(), s.timezone), Math.max(1, Math.round(s.durationMin / 1440))).getTime()) : new Date(start.getTime() + s.durationMin * 60_000);
}

/** Reminders for upcoming blocks and a Google copy for each (in the background). */
async function afterCreate(events: Event[]) {
  const now = Date.now();
  for (const e of events) {
    if (e.startAt.getTime() > now) await remindersService.syncEventReminder(e);
    await queueGoogleJob({ type: "push", eventId: e.id });
  }
}

/** Makes the series' missing blocks up to `until` (only after what it already made, so a deleted block stays deleted). */
async function fill(series: EventSeries, until: Date): Promise<Event[]> {
  const r = repeatOf(series);
  const end = series.untilAt && series.untilAt < until ? series.untilAt : until;
  const starts = occurrences(r, series.firstStartAt, series.timezone, end).filter((s) => s > series.generatedUntil);
  const created = starts.length
    ? await prisma.event.createManyAndReturn({
        data: starts.map((start) => ({
          title: series.title,
          description: series.description,
          color: series.color,
          taskId: series.taskId,
          allDay: series.allDay,
          startAt: start,
          endAt: endOf(start, series),
          ownerId: series.ownerId,
          seriesId: series.id,
          seriesStartAt: start,
        })),
      })
    : [];
  await prisma.eventSeries.update({ where: { id: series.id }, data: { generatedUntil: finishedBy(r, series.firstStartAt, series.timezone, end, series.untilAt) ? DONE : end } });
  await afterCreate(created);
  return created.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

type Template = { title: string; description: string | null; color: string | null; taskId: string | null; startAt: Date; endAt: Date; allDay: boolean };

/** A new series from its first block; returns that first block. */
export async function createSeries(auth: AccessClaims, block: Template, repeat: Repeat): Promise<EventDTO> {
  const series = await prisma.eventSeries.create({
    data: {
      ownerId: auth.sub,
      repeat: repeat as Prisma.InputJsonValue,
      firstStartAt: block.startAt,
      timezone: await timezoneOf(auth.sub),
      title: block.title,
      description: block.description,
      color: block.color,
      taskId: block.taskId,
      durationMin: Math.max(1, Math.round((block.endAt.getTime() - block.startAt.getTime()) / 60_000)),
      allDay: block.allDay,
      generatedUntil: new Date(block.startAt.getTime() - 1),
    },
  });
  // A series starting far ahead still gets its first few blocks.
  const until = new Date(Math.max(horizon().getTime(), addDays(block.startAt, 31).getTime()));
  const [first] = await fill(series, until);
  return toEventDTO(await prisma.event.findUniqueOrThrow({ where: { id: first.id }, include: eventInclude }));
}

/** Someone is looking ahead on the calendar: make the blocks of their series that far (within reason). */
export async function ensureUntil(ownerId: string, to: Date) {
  const until = new Date(Math.min(to.getTime(), addDays(new Date(), LOOKAHEAD_MAX_DAYS).getTime()));
  const due = await prisma.eventSeries.findMany({ where: { ownerId, generatedUntil: { lt: until } } });
  for (const s of due) await fill(s, until);
}

/** Daily: every series keeps about six months of blocks ahead. */
export async function topUpAll() {
  const due = await asSystem(() =>
    prisma.eventSeries.findMany({ where: { generatedUntil: { lt: addDays(new Date(), HORIZON_DAYS - 7) } }, select: { id: true, companyId: true } }),
  );
  for (const { id, companyId } of due) {
    await asCompany(companyId, async () => {
      const s = await prisma.eventSeries.findUnique({ where: { id } });
      if (s) await fill(s, horizon());
    });
  }
}

/** Takes blocks off the calendar (and out of Google, and their reminders). */
async function removeEvents(events: Pick<Event, "id" | "ownerId" | "externalId">[]) {
  if (!events.length) return;
  await prisma.event.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
  await prisma.reminder.deleteMany({ where: { kind: "EVENT_START", targetId: { in: events.map((e) => e.id) } } });
  for (const e of events) if (e.externalId) await queueGoogleJob({ type: "delete", ownerId: e.ownerId, externalId: e.externalId });
}

const keyOf = (e: Pick<Event, "seriesStartAt" | "startAt">) => e.seriesStartAt ?? e.startAt;

/**
 * Ends `series` just before `from` (all of it, if `from` is its first block) and removes its blocks
 * from there on. Returns how many blocks it had before `from`.
 */
async function cutAt(series: EventSeries, from: Date) {
  const doomed = await prisma.event.findMany({ where: { seriesId: series.id, seriesStartAt: { gte: from } }, select: { id: true, ownerId: true, externalId: true } });
  await removeEvents(doomed);
  const before = occurrences(repeatOf(series), series.firstStartAt, series.timezone, from).length;
  if (before === 0) {
    // Nothing left before the cut: blocks moved on their own keep living as plain blocks.
    await prisma.eventSeries.delete({ where: { id: series.id } });
  } else await prisma.eventSeries.update({ where: { id: series.id }, data: { untilAt: from } });
  return before;
}

type Changes = { title?: string; description?: string | null; color?: string | null; taskId?: string | null; startAt?: Date; endAt?: Date; allDay?: boolean; repeat?: Repeat | null };

async function findOwnedSeries(auth: AccessClaims, event: Event) {
  const series = event.seriesId ? await prisma.eventSeries.findFirst({ where: { id: event.seriesId, ownerId: auth.sub } }) : null;
  if (!series) throw notFound("Repeating block");
  return series;
}

/**
 * Change a block of a series beyond itself: "following" (it and the ones after) or "all". Fields
 * like the title change on every block; a new time, length or repeat rule starts a new series from
 * that block ("all": from the first block that isn't over yet; earlier blocks keep their times).
 */
export async function updateSeries(auth: AccessClaims, event: Event, changes: Changes, scope: Exclude<SeriesScope, "this">): Promise<EventDTO> {
  const series = await findOwnedSeries(auth, event);
  const fields = Object.fromEntries(Object.entries({ title: changes.title, description: changes.description, color: changes.color, taskId: changes.taskId }).filter(([, v]) => v !== undefined));
  const newStart = changes.startAt ?? event.startAt;
  const newEnd = changes.endAt ?? event.endAt;
  const allDay = changes.allDay ?? event.allDay;
  const timing = newStart.getTime() !== event.startAt.getTime() || newEnd.getTime() !== event.endAt.getTime() || allDay !== event.allDay;
  const repeatChanged = changes.repeat !== undefined && JSON.stringify(changes.repeat) !== JSON.stringify(repeatOf(series));

  // "All": the title and the like change everywhere, past blocks included.
  let pivot: Event | null = event;
  if (scope === "all") {
    if (Object.keys(fields).length) {
      await prisma.event.updateMany({ where: { seriesId: series.id }, data: fields });
      await prisma.eventSeries.update({ where: { id: series.id }, data: fields });
      const ids = await prisma.event.findMany({ where: { seriesId: series.id }, select: { id: true } });
      for (const { id } of ids) await queueGoogleJob({ type: "push", eventId: id });
    }
    pivot = timing || repeatChanged ? await prisma.event.findFirst({ where: { seriesId: series.id, endAt: { gt: new Date() } }, orderBy: { seriesStartAt: "asc" } }) : null;
    if (!pivot) return toEventDTO(await prisma.event.findUniqueOrThrow({ where: { id: event.id }, include: eventInclude }));
  } else if (!Object.keys(fields).length && !timing && !repeatChanged) {
    return toEventDTO(await prisma.event.findUniqueOrThrow({ where: { id: event.id }, include: eventInclude }));
  }

  // From the pivot on: a new series (or one plain block, when repeating stops), moved like the edited block.
  const shift = newStart.getTime() - event.startAt.getTime();
  const start = new Date(keyOf(pivot).getTime() + shift);
  const length = newEnd.getTime() - newStart.getTime();
  const old = repeatOf(series);
  const before = await cutAt(series, keyOf(pivot));
  const template = {
    title: (fields.title as string | undefined) ?? series.title,
    description: fields.description !== undefined ? (fields.description as string | null) : series.description,
    color: fields.color !== undefined ? (fields.color as string | null) : series.color,
    taskId: fields.taskId !== undefined ? (fields.taskId as string | null) : series.taskId,
    startAt: start,
    endAt: new Date(start.getTime() + length),
    allDay,
  };
  if (changes.repeat === null) {
    const single = await prisma.event.create({ data: { ...template, ownerId: auth.sub }, include: eventInclude });
    await afterCreate([single]);
    return toEventDTO(single);
  }
  // "Ends after N times" counts the whole series: the new part gets what's left.
  let repeat = changes.repeat ?? old;
  if (!repeatChanged && old.ends.type === "after") repeat = { ...old, ends: { type: "after", count: Math.max(1, old.ends.count - before) } };
  return createSeries(auth, template, repeat);
}

/** Delete a block of a series: just it, it and the ones after, or the whole series. */
export async function deleteFromSeries(auth: AccessClaims, event: Event, scope: Exclude<SeriesScope, "this">) {
  const series = await findOwnedSeries(auth, event);
  if (scope === "all") {
    await removeEvents(await prisma.event.findMany({ where: { seriesId: series.id }, select: { id: true, ownerId: true, externalId: true } }));
    await prisma.eventSeries.delete({ where: { id: series.id } });
    return;
  }
  await cutAt(series, keyOf(event));
  // The block itself goes too, even if it was moved before the cut.
  if (await prisma.event.count({ where: { id: event.id } })) await removeEvents([event]);
}
