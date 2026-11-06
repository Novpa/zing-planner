import { z } from "zod";

export const TIME_ENTRY_SOURCES = ["TIMER", "CALENDAR", "MANUAL"] as const;
export type TimeEntrySource = (typeof TIME_ENTRY_SOURCES)[number];

const MAX_RANGE_DAYS = 100;

export const startTimerSchema = z.object({
  taskId: z.string().nullish(),
  note: z.string().trim().max(500).nullish(),
});
export type StartTimerInput = z.input<typeof startTimerSchema>;

/** Log a finished block of time, e.g. accepting a calendar suggestion. */
export const createTimeEntrySchema = z
  .object({
    startedAt: z.coerce.date(),
    endedAt: z.coerce.date(),
    taskId: z.string().nullish(),
    eventId: z.string().nullish(),
    note: z.string().trim().max(500).nullish(),
  })
  .refine((e) => e.endedAt > e.startedAt, { message: "End must be after start", path: ["endedAt"] });
export type CreateTimeEntryInput = z.input<typeof createTimeEntrySchema>;

export const updateTimeEntrySchema = z.object({
  startedAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().optional(),
  taskId: z.string().nullish(),
  note: z.string().trim().max(500).nullish(),
});
export type UpdateTimeEntryInput = z.input<typeof updateTimeEntrySchema>;

export const listTimeEntriesQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    taskId: z.string().optional(),
    /** Whose entries; defaults to the caller. Others require manager/admin. */
    userId: z.string().optional(),
  })
  .refine((q) => !q.from || !q.to || q.to > q.from, { message: "`to` must be after `from`", path: ["to"] })
  .refine((q) => !q.from || !q.to || q.to.getTime() - q.from.getTime() <= MAX_RANGE_DAYS * 86_400_000, {
    message: `Range can't exceed ${MAX_RANGE_DAYS} days`,
    path: ["to"],
  })
  .refine((q) => q.taskId || (q.from && q.to), { message: "Provide a taskId or a from/to range", path: ["from"] });
export type ListTimeEntriesQuery = z.input<typeof listTimeEntriesQuerySchema>;

export interface TimeEntryDTO {
  id: string;
  userId: string;
  startedAt: string;
  /** null while the timer is running */
  endedAt: string | null;
  /** Whole minutes; null while running */
  durationMin: number | null;
  source: TimeEntrySource;
  note: string | null;
  taskId: string | null;
  task: { id: string; title: string; project: { id: string; name: string; color: string } | null } | null;
  eventId: string | null;
}

/** A finished calendar block with no time logged against it yet. */
export interface TimeSuggestionDTO {
  eventId: string;
  title: string;
  startAt: string;
  endAt: string;
  durationMin: number;
  task: { id: string; title: string; project: { id: string; name: string; color: string } | null } | null;
}
