import { z } from "zod";
import type { NoteSummaryDTO } from "./notes";
import type { TableSummaryDTO } from "./tables";

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Must be a hex color like #6366f1");
/** One emoji (may be several code points, e.g. skin tones or flags). */
const emoji = z.string().trim().min(1).max(16);

export const createSpaceSchema = z.object({
  name: z.string().trim().min(1).max(60),
  emoji: emoji.optional(),
  color: hexColor.optional(),
  isPrivate: z.boolean().optional(),
  /** Private spaces: who else can see it (the creator is always a member). */
  memberIds: z.array(z.string().min(1)).max(200).optional(),
});
export type CreateSpaceInput = z.input<typeof createSpaceSchema>;

export const updateSpaceSchema = createSpaceSchema.partial().extend({ position: z.number().finite().optional() });
export type UpdateSpaceInput = z.input<typeof updateSpaceSchema>;

export const createFolderSchema = z.object({
  spaceId: z.string().min(1),
  name: z.string().trim().min(1).max(60),
  emoji: emoji.optional(),
  color: hexColor.nullish(),
});
export type CreateFolderInput = z.input<typeof createFolderSchema>;

export const updateFolderSchema = createFolderSchema.partial().extend({ position: z.number().finite().optional() });
export type UpdateFolderInput = z.input<typeof updateFolderSchema>;

export interface ListSummaryDTO {
  id: string;
  name: string;
  emoji: string | null;
  color: string;
  spaceId: string;
  folderId: string | null;
  position: number;
  /** Top-level tasks (subtasks don't count toward progress). */
  openCount: number;
  doneCount: number;
}

export interface FolderDTO {
  id: string;
  spaceId: string;
  name: string;
  emoji: string;
  color: string | null;
  position: number;
  lists: ListSummaryDTO[];
}

export interface SpaceDTO {
  id: string;
  name: string;
  emoji: string;
  color: string;
  isPrivate: boolean;
  position: number;
  /** Private spaces only. */
  memberIds: string[];
  folders: FolderDTO[];
  /** Lists directly in the space (not in a folder). */
  lists: ListSummaryDTO[];
  /** Every note in the space (flat): place them with `folderId` / `parentId`. */
  notes: NoteSummaryDTO[];
  /** Every table in the space (flat): place them with `folderId`. */
  tables: TableSummaryDTO[];
}

/** Ordering: new items go after the last one; moving between two items takes the midpoint. */
export const POSITION_STEP = 1024;
export function positionBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return after! - POSITION_STEP;
  if (after === undefined) return before + POSITION_STEP;
  return (before + after) / 2;
}

/** Progress of a list (0–1); null when it has no tasks yet. */
export function listProgress(l: Pick<ListSummaryDTO, "openCount" | "doneCount">): number | null {
  const total = l.openCount + l.doneCount;
  return total ? l.doneCount / total : null;
}
