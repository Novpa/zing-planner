import { z } from "zod";
import type { PublicUser } from "./auth";

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const prioritySchema = z.enum(PRIORITIES);
export type Priority = z.infer<typeof prioritySchema>;

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(10_000).nullish(),
  status: taskStatusSchema.optional(),
  priority: prioritySchema.optional(),
  dueAt: z.coerce.date().nullish(),
  dueHasTime: z.boolean().optional(),
  estimateMin: z.number().int().min(1).max(24 * 60 * 7).nullish(),
  projectId: z.string().nullish(),
  assigneeId: z.string().nullish(),
  parentId: z.string().nullish(),
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = createTaskSchema.omit({ parentId: true }).partial().extend({
  position: z.number().finite().optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

const csv = <T extends z.ZodTypeAny>(item: T) =>
  z
    .string()
    .transform((s) => s.split(",").filter(Boolean))
    .pipe(z.array(item));

export const listTasksQuerySchema = z.object({
  /** "me" or a user id */
  assigneeId: z.string().optional(),
  projectId: z.string().optional(),
  /** Tasks in any list of this space. */
  spaceId: z.string().optional(),
  status: csv(taskStatusSchema).optional(),
  dueFrom: z.coerce.date().optional(),
  dueTo: z.coerce.date().optional(),
  q: z.string().trim().max(200).optional(),
  /** Top-level tasks only unless set. */
  parentId: z.string().optional(),
  /** "true": only tasks with no upcoming time block on the calendar. */
  unscheduled: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});
export type ListTasksQuery = z.input<typeof listTasksQuerySchema>;

export interface TaskDTO {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: Priority;
  dueAt: string | null;
  dueHasTime: boolean;
  estimateMin: number | null;
  position: number;
  projectId: string | null;
  project: { id: string; name: string; color: string } | null;
  assigneeId: string | null;
  assignee: PublicUser | null;
  creatorId: string;
  parentId: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  subtaskCount: { total: number; done: number };
  /** Total minutes tracked on this task (includes a running timer). */
  trackedMin: number;
  /** The next (or current) calendar block for this task, if any. */
  nextBlock: { eventId: string; startAt: string; endAt: string } | null;
}

export interface TaskDetailDTO extends TaskDTO {
  subtasks: TaskDTO[];
}
