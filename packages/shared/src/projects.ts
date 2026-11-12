import { z } from "zod";

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Must be a hex color like #6366f1");

/** A "List" in the app. Without a space it goes into the first space you can see (created if needed). */
export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: hexColor.optional(),
  emoji: z.string().trim().min(1).max(16).nullish(),
  description: z.string().trim().max(500).nullish(),
  spaceId: z.string().min(1).optional(),
  folderId: z.string().min(1).nullish(),
  teamId: z.string().nullish(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = createProjectSchema
  .partial()
  .extend({ archived: z.boolean().optional(), position: z.number().finite().optional() });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export interface ProjectDTO {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  description: string | null;
  spaceId: string;
  folderId: string | null;
  position: number;
  teamId: string | null;
  archived: boolean;
  openTaskCount: number;
}
