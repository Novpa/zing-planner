import { z } from "zod";
import type { CallDTO } from "./calls";
import type { NotificationDTO } from "./notifications";
import type { TableChange } from "./tables";

export const MESSAGE_MAX_LENGTH = 4000;

export const createChannelSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .transform((s) => s.replace(/^#/, "").replace(/\s+/g, "-"))
    .pipe(z.string().regex(/^[a-z0-9][a-z0-9-_]{0,39}$/, "Use letters, numbers, - or _ (max 40)")),
  topic: z.string().trim().max(200).nullish(),
});
export type CreateChannelInput = z.input<typeof createChannelSchema>;

export const openDmSchema = z.object({ userId: z.string().min(1) });

export const sendMessageSchema = z.object({ body: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH) });
export type SendMessageInput = z.input<typeof sendMessageSchema>;

export const listMessagesQuerySchema = z.object({
  /** Message id to page backwards from (exclusive). */
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export interface ChannelDTO {
  id: string;
  type: "PUBLIC" | "DIRECT";
  /** Public: the slug ("general"). Direct: the other person's name. */
  name: string;
  topic: string | null;
  isDefault: boolean;
  /** Direct channels: the other participant. */
  otherUser: { id: string; name: string; avatarColor: string } | null;
  memberCount: number;
  joined: boolean;
  unreadCount: number;
  lastMessageAt: string;
  lastReadAt: string | null;
}

export interface MessageDTO {
  id: string;
  channelId: string;
  author: { id: string; name: string; avatarColor: string };
  /** Empty when deleted. */
  body: string;
  mentions: string[];
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

// ---------- Mentions: @[Display Name](userId)

const MENTION_RE = /@\[([^\]\n]{1,100})\]\(([a-z0-9]{8,40})\)/gi;

/** Unique user ids mentioned in a message body. */
export function extractMentionIds(body: string): string[] {
  return [...new Set([...body.matchAll(MENTION_RE)].map((m) => m[2]))];
}

export type MessagePart = { type: "text"; text: string } | { type: "mention"; name: string; userId: string };

/** Splits a body into text and mention parts for rendering. */
export function parseMessageBody(body: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let last = 0;
  for (const m of body.matchAll(MENTION_RE)) {
    if (m.index! > last) parts.push({ type: "text", text: body.slice(last, m.index) });
    parts.push({ type: "mention", name: m[1], userId: m[2] });
    last = m.index! + m[0].length;
  }
  if (last < body.length) parts.push({ type: "text", text: body.slice(last) });
  return parts;
}

/** Body with mentions shown as plain "@Name" (for previews and notifications). */
export const plainMessageText = (body: string) => body.replace(MENTION_RE, (_, name: string) => `@${name}`);

// ---------- Realtime (Socket.IO) contract shared by server and client

export interface ServerToClientEvents {
  "message:new": (message: MessageDTO) => void;
  "message:updated": (message: MessageDTO) => void;
  "channel:updated": (payload: { channelId: string }) => void;
  /** Another tab/device of the same user read a channel. */
  "channel:read": (payload: { channelId: string; lastReadAt: string }) => void;
  typing: (payload: { channelId: string; userId: string; name: string }) => void;
  "presence:changed": (payload: { userId: string; online: boolean }) => void;
  "notification:new": (notification: NotificationDTO) => void;
  "timer:changed": () => void;
  /** Calendar events changed outside this tab (e.g. Google sync). */
  "events:changed": () => void;
  /** A call started, changed (people joined/left, recording) or ended. */
  "call:updated": (call: CallDTO) => void;
  /** Someone started a call you can join: show the incoming-call card. */
  "call:ringing": (call: CallDTO) => void;
  /** Live note editing (Yjs): a sync-protocol message or an awareness (cursors/presence) update. */
  "note:sync": (payload: { noteId: string; message: Uint8Array }) => void;
  "note:awareness": (payload: { noteId: string; update: Uint8Array }) => void;
  /** A note was added, renamed, moved or archived somewhere: refresh the spaces tree. */
  "notes:changed": () => void;
  /** A table was added, renamed, moved or archived somewhere: refresh the spaces tree. */
  "tables:changed": () => void;
  /** Someone changed a table you have open (rows, columns, views). */
  "table:changed": (payload: { tableId: string; change: TableChange; by: string }) => void;
  /** A planner (made from a template) was added, renamed, changed or deleted: refresh the Templates page. */
  "planners:changed": () => void;
  /** Someone added, moved or removed a block on a space calendar: refetch it if you have it open. */
  "space-events:changed": (payload: { spaceId: string }) => void;
  /** The company's name, logo or features changed (platform console): reload "me". */
  "company:changed": () => void;
}

export interface ClientToServerEvents {
  typing: (payload: { channelId: string }) => void;
  "note:join": (payload: { noteId: string }, ack: (result: { ok: true } | { ok: false; error: string }) => void) => void;
  "note:leave": (payload: { noteId: string }) => void;
  "table:join": (payload: { tableId: string }, ack: (result: { ok: true } | { ok: false; error: string }) => void) => void;
  "table:leave": (payload: { tableId: string }) => void;
  "note:sync": (payload: { noteId: string; message: Uint8Array }) => void;
  "note:awareness": (payload: { noteId: string; update: Uint8Array }) => void;
}
