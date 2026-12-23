import { z } from "zod";

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Must be a hex color like #6366f1");
const emoji = z.string().trim().min(1).max(16);

/** Sub-pages can go this deep (a note, its sub-page, and one more level). */
export const NOTE_MAX_DEPTH = 3;
/** Yjs XML fragment that holds a note's BlockNote document (client and server must agree). */
export const NOTE_FRAGMENT = "document-store";
/** A new note can start with content written in markdown (Zing's strategy documents). */
export const NOTE_MARKDOWN_MAX = 100_000;

/** Where a note lives. A sub-page takes its space (and folder) from its parent. */
export const createNoteSchema = z.object({
  /** Optional client-chosen id, so a new note can open before the server answers. */
  id: z
    .string()
    .regex(/^[a-z0-9]{20,40}$/, "Invalid id")
    .optional(),
  spaceId: z.string().min(1).optional(),
  folderId: z.string().min(1).nullish(),
  parentId: z.string().min(1).nullish(),
  title: z.string().trim().max(200).optional(),
  emoji: emoji.nullish(),
  color: hexColor.nullish(),
  markdown: z.string().max(NOTE_MARKDOWN_MAX).optional(),
});
export type CreateNoteInput = z.input<typeof createNoteSchema>;

export const updateNoteSchema = createNoteSchema.omit({ id: true, markdown: true }).extend({ position: z.number().finite().optional() });
export type UpdateNoteInput = z.input<typeof updateNoteSchema>;

export const listNotesQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  archived: z.enum(["true", "false"]).optional(),
  spaceId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export interface NoteSummaryDTO {
  id: string;
  title: string;
  emoji: string | null;
  color: string | null;
  spaceId: string;
  /** Only top-level notes sit in a folder; sub-pages follow their parent. */
  folderId: string | null;
  parentId: string | null;
  position: number;
  updatedAt: string;
  /** Who can delete it: its creator, or an admin/manager. */
  createdById: string | null;
}

export interface NoteDTO extends NoteSummaryDTO {
  createdBy: { id: string; name: string } | null;
  updatedBy: { id: string; name: string } | null;
  createdAt: string;
  archivedAt: string | null;
}

/** A search hit: where the text matched. */
export interface NoteSearchHitDTO extends NoteSummaryDTO {
  snippet: string;
}

export const noteMentionSchema = z.object({ userId: z.string().min(1) });

/** Images people can put in notes. */
export const NOTE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
/** Uploads pass through Vercel's /api proxy, which caps request bodies at 4.5 MB. */
export const NOTE_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

/** Untitled notes still need something to show. */
export const noteTitle = (n: Pick<NoteSummaryDTO, "title">) => n.title.trim() || "Untitled";

/** Why a version was saved: while editing, before a restore, or around an approved Zing update. */
export const NOTE_VERSION_REASONS = ["edit", "before-restore", "before-zing", "zing"] as const;
export type NoteVersionReason = (typeof NOTE_VERSION_REASONS)[number];

/** A saved copy of a note, in its History list. */
export interface NoteVersionDTO {
  id: string;
  noteId: string;
  title: string;
  reason: NoteVersionReason;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  /** The start of its text, to tell versions apart. */
  preview: string;
}

/** One version opened: its document (a Yjs update, base64) and text, plus the note's text now, to compare. */
export interface NoteVersionDetailDTO extends NoteVersionDTO {
  ydoc: string;
  text: string;
  currentText: string;
}
