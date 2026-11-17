import type { CompanyDTO } from "./company";
import { z } from "zod";

export const ROLES = ["ADMIN", "MANAGER", "MEMBER"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const inviteUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100),
  role: roleSchema.default("MEMBER"),
});
export type InviteUserInput = z.infer<typeof inviteUserSchema>;

export const acceptInviteSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

export const REMINDER_LEAD_OPTIONS = [0, 5, 10, 15, 30, 60] as const;

const isValidTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  timezone: z.string().refine(isValidTimezone, "Unknown timezone").optional(),
  emailNotifications: z.boolean().optional(),
  /** Minutes before an event/due time to remind; 0 turns reminders off. */
  reminderLeadMin: z
    .number()
    .int()
    .refine((n) => (REMINDER_LEAD_OPTIONS as readonly number[]).includes(n), "Unsupported reminder time")
    .optional(),
  dailyDigest: z.boolean().optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  timezone: string;
  avatarColor: string;
}

/** The signed-in user, including their own preferences. */
export interface MeDTO extends PublicUser {
  emailNotifications: boolean;
  reminderLeadMin: number;
  dailyDigest: boolean;
  company: CompanyDTO;
  /** Runs the platform: sees the companies console (never other companies' content). */
  isSuperAdmin: boolean;
}
