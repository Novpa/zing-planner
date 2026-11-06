import { z } from "zod";

const MAX_RANGE_DAYS = 100;

export const reportQuerySchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    /** "me": your own numbers. "team": everyone (managers/admins only). */
    scope: z.enum(["me", "team"]).default("me"),
  })
  .refine((q) => q.to > q.from, { message: "`to` must be after `from`", path: ["to"] })
  .refine((q) => q.to.getTime() - q.from.getTime() <= MAX_RANGE_DAYS * 86_400_000, {
    message: `Range can't exceed ${MAX_RANGE_DAYS} days`,
    path: ["to"],
  });
export type ReportQuery = z.input<typeof reportQuerySchema>;

export interface ReportDTO {
  range: { from: string; to: string; timezone: string };
  totals: {
    trackedMin: number;
    plannedMin: number;
    completed: number;
    overdueNow: number;
    /** Working-hours capacity elapsed in the range (weekdays, up to now). */
    capacityMin: number;
  };
  /** Same-length period immediately before `from`, for deltas. */
  previous: { trackedMin: number; completed: number };
  /** One row per local day in the range. */
  byDay: { date: string; trackedMin: number; plannedMin: number; completed: number }[];
  /** Sorted by tracked time, largest first. projectId null = no project. */
  byProject: { projectId: string | null; name: string; color: string | null; trackedMin: number; completed: number }[];
  /** Only for scope=team. */
  byPerson: {
    userId: string;
    name: string;
    avatarColor: string;
    trackedMin: number;
    capacityMin: number;
    completed: number;
    overdueNow: number;
  }[];
  /** Completed tasks in range that had an estimate and tracked time. */
  estimates: {
    /** Sum tracked / sum estimated; null when there's nothing to compare. */
    ratio: number | null;
    tasks: { taskId: string; title: string; estimateMin: number; trackedMin: number }[];
  };
}
