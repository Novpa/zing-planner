import { z } from "zod";

/** Optional parts of Zing Planner that the platform owner turns on per company. Spaces, lists, tasks, calendar and Today are always there. */
export const FEATURES = {
  chat: { label: "Chat", description: "Channels and direct messages" },
  calls: { label: "Video calls", description: "Calls in chat and from calendar blocks, with recording" },
  notes: { label: "Notes", description: "Notion-like pages inside spaces, edited together live" },
  tables: { label: "Tables", description: "Custom databases inside spaces: your own columns, tags, sorting and filters" },
  files: { label: "Files in tables", description: "Attach documents and images to table cells (needs Cloudflare R2 on the server)" },
  assistant: { label: "AI assistant", description: "Ask Zing about tasks, plan the day, review tables and notes, and write strategy documents" },
  google: { label: "Google Calendar & Drive", description: "Two-way calendar sync and a copy of notes in Drive" },
  donors: { label: "Donor research", description: "Weekly AI research of funders that match your mission, with strategy updates to review (needs the AI assistant, Notes and Tables)" },
  templates: { label: "Templates", description: "Ready-made planners, e.g. a shared calendar for each space you pick" },
  reports: { label: "Reports", description: "Team workload and time reports" },
  time: { label: "Time tracking", description: "Timers and timesheets" },
} as const;
export type Feature = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as Feature[];
export const featureSchema = z.enum(FEATURE_KEYS as [Feature, ...Feature[]]);

export type CompanyStatus = "ACTIVE" | "SUSPENDED";

/** The signed-in person's company, as their app needs it. */
export interface CompanyDTO {
  id: string;
  name: string;
  color: string;
  logoUrl: string | null;
  features: Feature[];
}

/** A company in the platform console (no company content, only its setup and head count). */
export interface PlatformCompanyDTO extends CompanyDTO {
  slug: string;
  timezone: string;
  maxSeats: number | null;
  /** Monthly limit for Zing's AI spend in USD; null = no limit */
  aiBudgetUsd: number | null;
  status: CompanyStatus;
  createdAt: string;
  activeUsers: number;
  pendingInvites: number;
}

export interface PlatformAdminDTO {
  id: string;
  name: string;
  email: string;
  /** Still hasn't accepted their invite. */
  pending: boolean;
  active: boolean;
}

const name = z.string().trim().min(1).max(80);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const timezone = z.string().min(1).max(64);
const maxSeats = z.number().int().min(1).max(10_000).nullable();
const aiBudgetUsd = z.number().min(1).max(100_000).nullable();

export const createCompanySchema = z.object({
  name,
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, "Use lowercase letters, numbers and dashes"),
  color: color.optional(),
  timezone: timezone.optional(),
  features: z.array(featureSchema).optional(),
  maxSeats: maxSeats.optional(),
});
export type CreateCompanyInput = z.infer<typeof createCompanySchema>;

export const updateCompanySchema = z.object({
  name: name.optional(),
  color: color.optional(),
  timezone: timezone.optional(),
  features: z.array(featureSchema).optional(),
  maxSeats: maxSeats.optional(),
  aiBudgetUsd: aiBudgetUsd.optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

export const inviteCompanyAdminSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(80),
});
export type InviteCompanyAdminInput = z.infer<typeof inviteCompanyAdminSchema>;
