import { z } from "zod";

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Must be a hex color like #6366f1");

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: hexColor.optional(),
  teamId: z.string().nullish(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = createProjectSchema.partial().extend({ archived: z.boolean().optional() });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export interface ProjectDTO {
  id: string;
  name: string;
  color: string;
  teamId: string | null;
  archived: boolean;
  openTaskCount: number;
}
