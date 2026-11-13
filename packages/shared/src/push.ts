import { z } from "zod";

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  /** e.g. "Chrome on macOS" */
  deviceLabel: z.string().trim().max(100).optional(),
});
export type PushSubscriptionInput = z.input<typeof pushSubscriptionSchema>;

export const snoozeSchema = z.object({
  kind: z.enum(["EVENT_START", "TASK_DUE"]),
  targetId: z.string().min(1),
  minutes: z.number().int().min(1).max(24 * 60).default(10),
});

export interface PushStatusDTO {
  /** False until the server has VAPID keys. */
  enabled: boolean;
  publicKey: string | null;
  /** Devices of yours that receive notifications. */
  devices: { id: string; endpoint: string; label: string | null; createdAt: string; lastSuccessAt: string | null }[];
}

/** What the service worker receives in each push. */
export interface PushMessage {
  title: string;
  body: string;
  /** Page to open on click (relative). */
  url: string;
  /** Same tag replaces an older notification instead of stacking (e.g. one per reminder). */
  tag: string;
  /** Offer Snooze / Mark done buttons (where the system supports them). */
  reminder?: { kind: "EVENT_START" | "TASK_DUE"; targetId: string; taskId: string | null };
  /** Keep it on screen until the person acts (incoming calls). */
  requireInteraction?: boolean;
}
