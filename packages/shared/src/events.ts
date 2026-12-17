import { z } from "zod";
import type { Priority, TaskStatus } from "./tasks";

const MAX_RANGE_DAYS = 100;

/**
 * Block colors = Google Calendar's event colors, so a color picked in Zing Planner shows the same in Google
 * (and back). `googleId` is Google's colorId.
 */
export const EVENT_COLORS = [
  { googleId: "11", name: "Tomato", hex: "#d50000" },
  { googleId: "4", name: "Flamingo", hex: "#e67c73" },
  { googleId: "6", name: "Tangerine", hex: "#f4511e" },
  { googleId: "5", name: "Banana", hex: "#f6bf26" },
  { googleId: "2", name: "Sage", hex: "#33b679" },
  { googleId: "10", name: "Basil", hex: "#0b8043" },
  { googleId: "7", name: "Peacock", hex: "#039be5" },
  { googleId: "9", name: "Blueberry", hex: "#3f51b5" },
  { googleId: "1", name: "Lavender", hex: "#7986cb" },
  { googleId: "3", name: "Grape", hex: "#8e24aa" },
  { googleId: "8", name: "Graphite", hex: "#616161" },
] as const;
export type EventColor = (typeof EVENT_COLORS)[number]["hex"];
const eventColorSchema = z.enum(EVENT_COLORS.map((c) => c.hex) as [EventColor, ...EventColor[]]);

const eventFields = z.object({
  title: z.string().trim().min(1).max(300),
  /** Notes, agenda, links. Empty = none. */
  description: z.string().max(10_000).nullable(),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  allDay: z.boolean(),
  taskId: z.string().nullable(),
  /** null = automatic (project color) */
  color: eventColorSchema.nullable(),
});

// ---------- Repeating blocks (Google-style: presets, or every N days/weeks/months/years)

/** 0 = Monday … 6 = Sunday. */
export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
/** Upper bound for a series that ends after N times. */
export const REPEAT_MAX_COUNT = 730;

export const repeatSchema = z.object({
  freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int().min(1).max(99).default(1),
  /** Weekly: which days (default: the first block's day). */
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  /** Monthly: the same date ("day 17"), or the same weekday of the month ("third Tuesday", "last Friday"). */
  monthlyBy: z.enum(["date", "weekday"]).optional(),
  ends: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("never") }),
      /** The last day it may happen (inclusive), YYYY-MM-DD in the owner's timezone. */
      z.object({ type: z.literal("on"), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      z.object({ type: z.literal("after"), count: z.number().int().min(1).max(REPEAT_MAX_COUNT) }),
    ])
    .default({ type: "never" }),
});
export type Repeat = z.output<typeof repeatSchema>;
export type RepeatInput = z.input<typeof repeatSchema>;

/** Changing or deleting one block of a series: just it, it and the ones after, or the whole series. */
export const seriesScopeSchema = z.enum(["this", "following", "all"]);
export type SeriesScope = z.infer<typeof seriesScopeSchema>;

const ORDINALS = ["first", "second", "third", "fourth", "last"];
/** Which "Nth weekday" a date is in its month (4 = last, for dates in the month's last 7 days). */
export function weekOfMonth(d: Date) {
  const nth = Math.ceil(d.getDate() / 7) - 1;
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return d.getDate() + 7 > daysInMonth ? 4 : nth;
}
export const weekdayIndex = (d: Date) => (d.getDay() + 6) % 7;

/** "Weekly on Monday, Wednesday", "Every 2 months on the third Tuesday, 5 times"… for a series starting at `start` (local time). */
export function describeRepeat(r: Repeat, start: Date): string {
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[r.freq];
  const every = r.interval === 1 ? { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Annually" }[r.freq] : `Every ${r.interval} ${unit}s`;
  let on = "";
  if (r.freq === "weekly") {
    const days = (r.weekdays?.length ? [...r.weekdays].sort() : [weekdayIndex(start)]).map((i) => WEEKDAY_NAMES[i]);
    on = days.join(",") === "Monday,Tuesday,Wednesday,Thursday,Friday" && r.interval === 1 ? "" : ` on ${days.join(", ")}`;
    if (!on && r.interval === 1) return withEnd("Every weekday (Monday to Friday)", r);
  } else if (r.freq === "monthly") {
    on = r.monthlyBy === "weekday" ? ` on the ${ORDINALS[weekOfMonth(start)]} ${WEEKDAY_NAMES[weekdayIndex(start)]}` : ` on day ${start.getDate()}`;
  } else if (r.freq === "yearly") {
    on = ` on ${start.toLocaleDateString("en", { month: "long", day: "numeric" })}`;
  }
  return withEnd(every + on, r);
}
function withEnd(text: string, r: Repeat) {
  if (r.ends.type === "after") return `${text}, ${r.ends.count} time${r.ends.count === 1 ? "" : "s"}`;
  if (r.ends.type === "on") {
    const [y, m, d] = r.ends.date.split("-").map(Number);
    return `${text}, until ${new Date(y, m - 1, d).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}`;
  }
  return text;
}

const endAfterStart = (e: { startAt?: Date; endAt?: Date }) => !e.startAt || !e.endAt || e.endAt > e.startAt;
const endAfterStartIssue = { message: "End must be after start", path: ["endAt"] };

/** Add the block to a list: Zing Planner creates a task there (title, length as estimate, assigned to you) and links it. */
const listId = z.string().min(1).nullish();

/** A title is optional when scheduling a task: it defaults to the task's title. */
export const createEventSchema = eventFields
  .extend({
    title: eventFields.shape.title.optional(),
    description: eventFields.shape.description.optional(),
    allDay: z.boolean().optional(),
    taskId: z.string().nullish(),
    color: eventColorSchema.nullish(),
    listId,
    /** Repeat this block (a series of blocks). */
    repeat: repeatSchema.nullish(),
  })
  .refine(endAfterStart, endAfterStartIssue)
  .refine((e) => e.title || e.taskId, { message: "Title is required", path: ["title"] });
export type CreateEventInput = z.input<typeof createEventSchema>;

export const updateEventSchema = eventFields
  .partial()
  .extend({
    listId,
    /** A new repeat rule, or null to stop repeating (from this block on). */
    repeat: repeatSchema.nullable().optional(),
    /** For a block in a series: which blocks the change applies to (default: this one). */
    scope: seriesScopeSchema.optional(),
  })
  .refine(endAfterStart, endAfterStartIssue);
export type UpdateEventInput = z.input<typeof updateEventSchema>;

export const deleteEventQuerySchema = z.object({ scope: seriesScopeSchema.default("this") });

export const listEventsQuerySchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    /** Whose calendar; defaults to the caller. Viewing others requires manager/admin. */
    userId: z.string().optional(),
    /** "1": everyone's calendars together (managers/admins). Others' Google events come back as "Busy". */
    team: z.enum(["1"]).optional(),
  })
  .refine((q) => q.to > q.from, { message: "`to` must be after `from`", path: ["to"] })
  .refine((q) => q.to.getTime() - q.from.getTime() <= MAX_RANGE_DAYS * 86_400_000, {
    message: `Range can't exceed ${MAX_RANGE_DAYS} days`,
    path: ["to"],
  });
export type ListEventsQuery = z.input<typeof listEventsQuerySchema>;

export interface EventDTO {
  id: string;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  /** Chosen block color (one of EVENT_COLORS), or null for automatic. */
  color: string | null;
  ownerId: string;
  /** "orbit" for blocks made here; "google" for meetings imported from Google Calendar (read-only in Zing Planner);
   * "space" for a block on a space's shared calendar (see planners). */
  source: string;
  /** Open the event in the external calendar. */
  externalUrl: string | null;
  taskId: string | null;
  task: {
    id: string;
    title: string;
    status: TaskStatus;
    priority: Priority;
    project: { id: string; name: string; color: string } | null;
  } | null;
  /** Whose calendar this block is on. */
  owner: { id: string; name: string; avatarColor: string };
  /** Someone else's private block (their Google events, or a task you can't see): only the time is shown. */
  busy: boolean;
  /** A repeating block: its series and how it repeats. */
  seriesId?: string | null;
  repeat?: Repeat | null;
  /** Can't be moved or resized from this calendar (e.g. a shared space block, changed from its planner). */
  readOnly?: boolean;
}
