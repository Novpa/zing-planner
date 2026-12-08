import { z } from "zod";
import type { Priority, TaskStatus } from "./tasks";

export const ASSISTANT_MAX_MESSAGES = 20;
export const ASSISTANT_MAX_CHARS = 4000;

export const assistantChatSchema = z.object({
  /** The conversation so far, oldest first; the last item is the new user message. */
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(ASSISTANT_MAX_CHARS) }))
    .min(1)
    .max(ASSISTANT_MAX_MESSAGES)
    .refine((m) => m.at(-1)?.role === "user", "The last message must be from the user"),
  /** "Think harder": use the stronger model from the start (otherwise it takes over once Zing starts reading sources). */
  deep: z.boolean().optional(),
});
export type AssistantChatInput = z.input<typeof assistantChatSchema>;

/**
 * Changes the assistant suggests. It never applies them itself: the UI shows a card and,
 * when the user confirms, calls the regular API (so every permission check still applies).
 */
export type AssistantAction = { id: string; summary: string } & (
  | {
      type: "create_task";
      input: {
        title: string;
        dueAt?: string;
        dueHasTime?: boolean;
        estimateMin?: number;
        priority?: Priority;
        projectId?: string;
        assigneeId?: string;
      };
    }
  | {
      type: "update_task";
      taskId: string;
      patch: { status?: TaskStatus; dueAt?: string | null; dueHasTime?: boolean; priority?: Priority; estimateMin?: number | null; title?: string };
    }
  | { type: "schedule_block"; input: { title?: string; taskId?: string; startAt: string; endAt: string } }
  | { type: "start_timer"; input: { taskId?: string; note?: string } }
  | { type: "create_note"; spaceName: string; input: { spaceId: string; title: string; markdown: string } }
);

/** Server-sent events streamed by POST /assistant/chat. */
export type AssistantStreamEvent =
  | { type: "status"; text: string }
  | { type: "text"; delta: string }
  | { type: "action"; action: AssistantAction }
  /** The stronger model is answering from here on. */
  | { type: "deep" }
  | { type: "done" }
  | { type: "error"; message: string };

export interface AssistantStatusDTO {
  enabled: boolean;
  model: string | null;
  /** Used for reviews, strategy documents and "Think harder". */
  deepModel: string | null;
  /** The company's monthly AI budget: "warning" from 80%, "reached" at 100% (Zing pauses until the 1st). */
  budget: AiBudgetState;
  /** Spend and limit, for company admins only. */
  budgetUsage?: { usedUsd: number; limitUsd: number };
}

export type AiBudgetState = "ok" | "warning" | "reached";

export interface AiBudgetDTO {
  state: AiBudgetState;
  usedUsd: number;
  /** null = no limit */
  limitUsd: number | null;
}

/** One month of a company's Zing spend (platform console). */
export interface AiUsageMonthDTO {
  /** "2026-12" (UTC, like OpenAI's billing) */
  month: string;
  costUsd: number;
  questions: number;
  recordings: number;
  models: { model: string; costUsd: number; requests: number }[];
}

/** Voice input: the browser records a short clip, the API turns it into text for the message box. */
export const ASSISTANT_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
export const ASSISTANT_AUDIO_MAX_SECONDS = 120;

export interface AssistantTranscriptDTO {
  text: string;
}
