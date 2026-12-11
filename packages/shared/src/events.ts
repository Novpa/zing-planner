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

const endAfterStart = (e: { startAt?: Date; endAt?: Date }) => !e.startAt || !e.endAt || e.endAt > e.startAt;
const endAfterStartIssue = { message: "End must be after start", path: ["endAt"] };

/** Add the block to a list: Zing Planner creates a task there (title, length as estimate, assigned to you) and links it. */
const listId = z.string().min(1).nullish();

/** A title is optional when scheduling a task: it defaults to the task's title. */
export const createEventSchema = eventFields
  .extend({ title: eventFields.shape.title.optional(), description: eventFields.shape.description.optional(), allDay: z.boolean().optional(), taskId: z.string().nullish(), color: eventColorSchema.nullish(), listId })
  .refine(endAfterStart, endAfterStartIssue)
  .refine((e) => e.title || e.taskId, { message: "Title is required", path: ["title"] });
export type CreateEventInput = z.input<typeof createEventSchema>;

export const updateEventSchema = eventFields.partial().extend({ listId }).refine(endAfterStart, endAfterStartIssue);
export type UpdateEventInput = z.input<typeof updateEventSchema>;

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
  /** Can't be moved or resized from this calendar (e.g. a shared space block, changed from its planner). */
  readOnly?: boolean;
}
