import { z } from "zod";
import type { Priority, TaskStatus } from "./tasks";

const MAX_RANGE_DAYS = 100;

const eventFields = z.object({
  title: z.string().trim().min(1).max(300),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  allDay: z.boolean(),
  taskId: z.string().nullable(),
});

const endAfterStart = (e: { startAt?: Date; endAt?: Date }) => !e.startAt || !e.endAt || e.endAt > e.startAt;
const endAfterStartIssue = { message: "End must be after start", path: ["endAt"] };

/** A title is optional when scheduling a task: it defaults to the task's title. */
export const createEventSchema = eventFields
  .extend({ title: eventFields.shape.title.optional(), allDay: z.boolean().optional(), taskId: z.string().nullish() })
  .refine(endAfterStart, endAfterStartIssue)
  .refine((e) => e.title || e.taskId, { message: "Title is required", path: ["title"] });
export type CreateEventInput = z.input<typeof createEventSchema>;

export const updateEventSchema = eventFields.partial().refine(endAfterStart, endAfterStartIssue);
export type UpdateEventInput = z.input<typeof updateEventSchema>;

export const listEventsQuerySchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    /** Whose calendar; defaults to the caller. Viewing others requires manager/admin. */
    userId: z.string().optional(),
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
  startAt: string;
  endAt: string;
  allDay: boolean;
  ownerId: string;
  /** "orbit" for blocks made here; "google" for meetings imported from Google Calendar (read-only in Orbit). */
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
}
