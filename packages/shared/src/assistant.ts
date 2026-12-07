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
  | { type: "done" }
  | { type: "error"; message: string };

export interface AssistantStatusDTO {
  enabled: boolean;
  model: string | null;
}

/** Voice input: the browser records a short clip, the API turns it into text for the message box. */
export const ASSISTANT_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
export const ASSISTANT_AUDIO_MAX_SECONDS = 120;

export interface AssistantTranscriptDTO {
  text: string;
}
