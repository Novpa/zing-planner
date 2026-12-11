import { z } from "zod";
import { EVENT_COLORS, type EventColor, type EventDTO } from "./events";
import type { Priority, TaskStatus } from "./tasks";

const MAX_RANGE_DAYS = 100;

/** Ready-made starting points on the Templates page. More will join "basic". */
export const PLANNER_TEMPLATES = {
  basic: { label: "Basic", description: "A shared calendar for each space you pick. Every block is a task, and shows on the calendars of the people in that space." },
} as const;
export type PlannerTemplate = keyof typeof PLANNER_TEMPLATES;
const templateSchema = z.enum(Object.keys(PLANNER_TEMPLATES) as [PlannerTemplate, ...PlannerTemplate[]]);

/** More calendars side by side than this stop being readable. */
export const MAX_PLANNER_SPACES = 6;

const spaceIds = z
  .array(z.string().min(1))
  .min(1, "Pick at least one space")
  .max(MAX_PLANNER_SPACES, `Pick up to ${MAX_PLANNER_SPACES} spaces`)
  .refine((ids) => new Set(ids).size === ids.length, "Each space can only be picked once");

export const createPlannerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  template: templateSchema,
  /** In calendar order. */
  spaceIds,
});
export type CreatePlannerInput = z.input<typeof createPlannerSchema>;

export const updatePlannerSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  spaceIds: spaceIds.optional(),
});
export type UpdatePlannerInput = z.input<typeof updatePlannerSchema>;

export interface PlannerSpaceDTO {
  id: string;
  name: string;
  emoji: string;
  color: string;
}

export interface PlannerDTO {
  id: string;
  name: string;
  template: PlannerTemplate;
  /** Only the spaces you can see, in calendar order (private spaces you're not in are left out). */
  spaces: PlannerSpaceDTO[];
  createdBy: { id: string; name: string } | null;
  /** The creator, or an admin/manager: rename, change spaces, delete. */
  canManage: boolean;
  updatedAt: string;
}

// ---------- Blocks on a space's shared calendar

const colorSchema = z.enum(EVENT_COLORS.map((c) => c.hex) as [EventColor, ...EventColor[]]);
const endAfterStart = (e: { startAt?: Date; endAt?: Date }) => !e.startAt || !e.endAt || e.endAt > e.startAt;
const endAfterStartIssue = { message: "End must be after start", path: ["endAt"] };

const spaceEventFields = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().max(10_000).nullable(),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  allDay: z.boolean(),
  /** null = the space's color */
  color: colorSchema.nullable(),
  /** true: on the personal calendar of everyone who can see the space. false: only of `attendeeIds`. */
  everyone: z.boolean(),
  attendeeIds: z.array(z.string().min(1)).max(200),
});

/** A block is a task: it's made in `listId` (a list of that space), or in the space's "Planner" list when none is picked. */
export const createSpaceEventSchema = spaceEventFields
  .extend({
    spaceId: z.string().min(1),
    listId: z.string().min(1).nullish(),
    description: spaceEventFields.shape.description.optional(),
    allDay: z.boolean().optional(),
    color: colorSchema.nullish(),
    everyone: z.boolean().optional(),
    attendeeIds: spaceEventFields.shape.attendeeIds.optional(),
  })
  .refine(endAfterStart, endAfterStartIssue);
export type CreateSpaceEventInput = z.input<typeof createSpaceEventSchema>;

export const updateSpaceEventSchema = spaceEventFields.partial().refine(endAfterStart, endAfterStartIssue);
export type UpdateSpaceEventInput = z.input<typeof updateSpaceEventSchema>;

/** Where a space's blocks go when nobody picks a list (made on first use). */
export const PLANNER_LIST_NAME = "Planner";

export const listSpaceEventsQuerySchema = z
  .object({
    /** Comma-separated. */
    spaceIds: z
      .string()
      .min(1)
      .transform((s) => [...new Set(s.split(",").filter(Boolean))])
      .pipe(z.array(z.string()).min(1).max(MAX_PLANNER_SPACES)),
    from: z.coerce.date(),
    to: z.coerce.date(),
  })
  .refine((q) => q.to > q.from, { message: "`to` must be after `from`", path: ["to"] })
  .refine((q) => q.to.getTime() - q.from.getTime() <= MAX_RANGE_DAYS * 86_400_000, { message: `Range can't exceed ${MAX_RANGE_DAYS} days`, path: ["to"] });

export interface SpaceEventDTO {
  id: string;
  spaceId: string;
  /** The task's title (renaming either renames both). */
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string | null;
  everyone: boolean;
  attendeeIds: string[];
  taskId: string | null;
  task: {
    id: string;
    title: string;
    status: TaskStatus;
    priority: Priority;
    project: { id: string; name: string; color: string; folderName: string | null } | null;
  } | null;
  createdBy: { id: string; name: string; avatarColor: string } | null;
  updatedAt: string;
}

/** A space calendar: its own blocks, plus tasks from the space that someone put on their personal calendar (read-only here). */
export interface SpaceCalendarDTO {
  events: SpaceEventDTO[];
  taskBlocks: (EventDTO & { spaceId: string })[];
}
