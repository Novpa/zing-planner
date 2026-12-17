import { z } from "zod";

/**
 * Tables: customizable databases inside spaces (vendors, candidates, equipment…). People define the
 * columns; rows hold one value per column. Up to a few thousand rows, so the app sorts and filters
 * them itself; the server stores them and checks who may see them.
 */

export const TABLE_MAX_ROWS = 5000;
export const TABLE_MAX_COLUMNS = 100;
export const TABLE_BATCH_MAX = 500;
export const TABLE_CELL_MAX = 10_000;
/** Files column: per file, and per cell. */
export const FILE_MAX_BYTES = 25 * 1024 * 1024;
export const FILES_PER_CELL = 20;
/** A file taken out of every cell is kept this long (so Undo can bring it back), then deleted from storage. */
export const REMOVED_FILES_KEPT_DAYS = 30;

export const COLUMN_TYPES = {
  text: { label: "Text" },
  number: { label: "Number" },
  date: { label: "Date" },
  select: { label: "Select" },
  multi: { label: "Tags" },
  checkbox: { label: "Checkbox" },
  url: { label: "Link" },
  email: { label: "Email" },
  phone: { label: "Phone" },
  person: { label: "Person" },
  files: { label: "Files" },
  created_by: { label: "Created by" },
  last_edited: { label: "Last edited" },
} as const;
export type ColumnType = keyof typeof COLUMN_TYPES;
export const COLUMN_TYPE_KEYS = Object.keys(COLUMN_TYPES) as ColumnType[];
export const columnTypeSchema = z.enum(COLUMN_TYPE_KEYS as [ColumnType, ...ColumnType[]]);
/** Filled in by Zing Planner from the row itself; nobody types into them. */
export const AUTO_COLUMN_TYPES: readonly ColumnType[] = ["created_by", "last_edited"];

/** Colours for select options and tags (light background, readable text). */
export const CHOICE_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type ChoiceColor = (typeof CHOICE_COLORS)[number];

const id = z.string().regex(/^[a-z0-9]{8,40}$/, "Invalid id");
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Must be a hex color like #6366f1");
const emoji = z.string().trim().min(1).max(16);

export const choiceSchema = z.object({ id, label: z.string().trim().min(1).max(100), color: z.enum(CHOICE_COLORS) });
export type Choice = z.infer<typeof choiceSchema>;

export const columnOptionsSchema = z
  .object({
    /** Select and tag columns. */
    choices: z.array(choiceSchema).max(200).optional(),
    /** Number columns. */
    format: z.enum(["plain", "currency", "percent"]).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    decimals: z.number().int().min(0).max(6).optional(),
    /** Show the whole text on several lines (the row grows), like Excel's "Wrap text". */
    wrap: z.boolean().optional(),
  })
  .strict();
export type ColumnOptions = z.infer<typeof columnOptionsSchema>;

/** A file in a Files cell. The file itself is in storage; the server checks each one belongs to the table. */
export const fileRefSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(255),
  size: z.number().int().min(0).max(FILE_MAX_BYTES),
  mime: z.string().min(1).max(255),
});
export type FileRef = z.infer<typeof fileRefSchema>;

/** A stored cell value; null or missing means empty. */
export type CellValue = string | number | boolean | string[] | FileRef[] | null;

const text = z.string().max(TABLE_CELL_MAX);
/** What each column type may hold (dates are calendar days: YYYY-MM-DD). */
export const cellValueSchemas: Record<ColumnType, z.ZodType<CellValue>> = {
  text,
  number: z.number().finite(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  select: z.string().min(1).max(40),
  multi: z.array(z.string().min(1).max(40)).max(100),
  checkbox: z.boolean(),
  url: z.string().trim().max(2000),
  email: z.string().trim().max(320),
  phone: z.string().trim().max(50),
  person: z.string().min(1).max(40),
  files: z.array(fileRefSchema).max(FILES_PER_CELL, `Up to ${FILES_PER_CELL} files per cell`),
  created_by: z.null(),
  last_edited: z.null(),
};

export type CellValues = Record<string, CellValue>;
const cellValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.array(fileRefSchema), z.null()]);
const cellValues = z.record(z.string().min(1).max(40), cellValue);

// ---------- Tables

export const createTableSchema = z.object({
  /** Optional client-chosen id, so a new table opens before the server answers. */
  id: id.optional(),
  spaceId: z.string().min(1).optional(),
  folderId: z.string().min(1).nullish(),
  name: z.string().trim().max(200).optional(),
  emoji: emoji.nullish(),
  color: hexColor.nullish(),
  /** Starting columns (e.g. from a CSV import); otherwise Name, Tags and Notes. */
  columns: z
    .array(z.object({ id: id.optional(), name: z.string().trim().min(1).max(100), type: columnTypeSchema, options: columnOptionsSchema.optional() }))
    .min(1)
    .max(TABLE_MAX_COLUMNS)
    .optional(),
});
export type CreateTableInput = z.input<typeof createTableSchema>;

export const updateTableSchema = createTableSchema.omit({ id: true, columns: true }).extend({ position: z.number().finite().optional() });
export type UpdateTableInput = z.input<typeof updateTableSchema>;

// ---------- Columns

export const createColumnSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(100),
  type: columnTypeSchema,
  options: columnOptionsSchema.optional(),
  position: z.number().finite().optional(),
  width: z.number().int().min(60).max(1200).optional(),
});
export type CreateColumnInput = z.input<typeof createColumnSchema>;

export const updateColumnSchema = createColumnSchema.omit({ id: true }).partial();
export type UpdateColumnInput = z.input<typeof updateColumnSchema>;

// ---------- Rows

export const createRowsSchema = z.object({
  rows: z
    .array(z.object({ id: id.optional(), position: z.number().finite().optional(), values: cellValues.optional() }))
    .min(1)
    .max(TABLE_BATCH_MAX),
});
export type CreateRowsInput = z.input<typeof createRowsSchema>;

// ---------- Importing an Excel file

export const SPREADSHEET_MAX_BYTES = 10 * 1024 * 1024;

/** One sheet of an imported .xlsx, as text cells (row 0 is the header), with its merged blocks (inclusive). */
export interface SpreadsheetSheetDTO {
  name: string;
  cells: string[][];
  merges: { r0: number; r1: number; c0: number; c1: number }[];
}

// ---------- Merged cells

/** Merges can't hold files, and automatic columns fill themselves in. */
export const NOT_MERGEABLE: readonly ColumnType[] = ["files", "created_by", "last_edited"];
export const TABLE_MERGE_MAX_ROWS = 1000;

/**
 * A block of cells shown as one, like Excel's "Merge cells". Its rows and columns are listed (in
 * order); it's shown only while they sit side by side in the table's own order. The block's value is
 * in every row of its first column, so sorting, filtering, CSV and Zing still see it on each row.
 */
export interface MergeDTO {
  id: string;
  rowIds: string[];
  columnIds: string[];
}

export const createMergeSchema = z
  .object({
    rowIds: z.array(id).min(1).max(TABLE_MERGE_MAX_ROWS, `Merge up to ${TABLE_MERGE_MAX_ROWS.toLocaleString("en")} rows at a time`),
    columnIds: z.array(id).min(1).max(TABLE_MAX_COLUMNS),
  })
  .refine((m) => m.rowIds.length * m.columnIds.length > 1, "Pick more than one cell to merge")
  .refine((m) => new Set(m.rowIds).size === m.rowIds.length && new Set(m.columnIds).size === m.columnIds.length, "Each row and column only once");
export type CreateMergeInput = z.input<typeof createMergeSchema>;

export const setMergeValueSchema = z.object({ value: cellValue });

/** Only the cells sent change; the rest of the row is left alone (two people can edit one row). */
export const updateRowSchema = z.object({ values: cellValues.optional(), position: z.number().finite().optional() });
export type UpdateRowInput = z.input<typeof updateRowSchema>;

// ---------- Files

/** Step 1 of an upload: the server records the file and answers with a short-lived link the browser uploads to. */
export const startUploadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  size: z
    .number()
    .int()
    .min(0)
    .max(FILE_MAX_BYTES, `Files can be up to ${FILE_MAX_BYTES / 1024 / 1024} MB`),
  mime: z.string().trim().max(255).default(""),
});
export type StartUploadInput = z.input<typeof startUploadSchema>;
export interface StartUploadDTO {
  file: FileRef;
  /** PUT the file's bytes here with the same Content-Type, then call complete. */
  uploadUrl: string;
}
/** Opens or downloads a file (the server checks access, then redirects to storage). */
export const fileUrl = (id: string, opts: { download?: boolean } = {}) => `/api/v1/tables/files/${id}${opts.download ? "?download=1" : ""}`;
/** Files the browser can show itself (others are downloaded). */
export const isPreviewable = (mime: string) => /^(image\/(png|jpe?g|gif|webp|avif|bmp)|application\/pdf|text\/plain|video\/(mp4|webm)|audio\/[a-z0-9.+-]+)$/i.test(mime);
export const isImage = (mime: string) => /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(mime);

export const deleteRowsSchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(TABLE_BATCH_MAX) });

// ---------- Views

export const FILTER_OPS = ["is", "is_not", "contains", "not_contains", "empty", "not_empty", "gt", "lt", "before", "after", "checked", "unchecked"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const viewConfigSchema = z.object({
  sorts: z
    .array(z.object({ columnId: z.string(), dir: z.enum(["asc", "desc"]) }))
    .max(5)
    .default([]),
  filters: z
    .array(z.object({ columnId: z.string(), op: z.enum(FILTER_OPS), value: z.union([z.string(), z.number(), z.null()]).optional() }))
    .max(20)
    .default([]),
  groupBy: z.string().nullable().default(null),
  hidden: z.array(z.string()).max(TABLE_MAX_COLUMNS).default([]),
});
export type ViewConfig = z.output<typeof viewConfigSchema>;
export const emptyViewConfig = (): ViewConfig => ({ sorts: [], filters: [], groupBy: null, hidden: [] });

export const createViewSchema = z.object({ id: id.optional(), name: z.string().trim().min(1).max(60), config: viewConfigSchema.optional() });
export type CreateViewInput = z.input<typeof createViewSchema>;
export const updateViewSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), config: viewConfigSchema.optional(), position: z.number().finite().optional() });
export type UpdateViewInput = z.input<typeof updateViewSchema>;

export const searchTablesQuerySchema = z.object({ q: z.string().trim().min(1).max(100), limit: z.coerce.number().int().min(1).max(30).default(10) });

// ---------- DTOs

export interface TableSummaryDTO {
  id: string;
  name: string;
  emoji: string | null;
  color: string | null;
  spaceId: string;
  folderId: string | null;
  position: number;
  createdById: string | null;
  updatedAt: string;
}

export interface ColumnDTO {
  id: string;
  name: string;
  type: ColumnType;
  position: number;
  width: number;
  options: ColumnOptions;
}

export interface RowDTO {
  id: string;
  position: number;
  values: CellValues;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ViewDTO {
  id: string;
  name: string;
  position: number;
  config: ViewConfig;
}

export interface TableDTO extends TableSummaryDTO {
  columns: ColumnDTO[];
  rows: RowDTO[];
  views: ViewDTO[];
  merges: MergeDTO[];
  createdAt: string;
  archivedAt: string | null;
}

/** ⌘K: a table by name, or a row whose text matched. */
export interface TableSearchHitDTO {
  table: TableSummaryDTO;
  row: { id: string; snippet: string } | null;
}

/** Live changes to an open table, sent to everyone viewing it. */
export type TableChange =
  | { type: "rows"; rows: RowDTO[] }
  | { type: "rows:deleted"; ids: string[] }
  | { type: "column"; column: ColumnDTO; rows?: RowDTO[] }
  | { type: "column:deleted"; id: string }
  | { type: "view"; view: ViewDTO }
  | { type: "view:deleted"; id: string }
  | { type: "table"; table: TableSummaryDTO }
  | { type: "merges"; merges: MergeDTO[] };

export const tableName = (t: Pick<TableSummaryDTO, "name">) => t.name.trim() || "Untitled table";

// ---------- History

export type HistoryKind = "cell" | "rows:create" | "rows:delete" | "column:create" | "column:update" | "column:delete" | "merge" | "unmerge";

/** Labels saved with each change, so history still reads right after renames or deletions. */
export interface HistoryMeta {
  columnName?: string;
  columnType?: ColumnType;
  beforeText?: string;
  afterText?: string;
  /** The row's first cell, as it was. */
  rowLabel?: string;
  count?: number;
  rowLabels?: string[];
  /** Column edits in words ("renamed from Price", "Text → Number"). */
  changes?: string[];
  /** This change put back an earlier one. */
  restored?: boolean;
  /** Merge: how many rows and columns, and how many filled cells it cleared. */
  rows?: number;
  columns?: number;
  cleared?: number;
}

export interface HistoryEntryDTO {
  id: string;
  kind: HistoryKind;
  rowId: string | null;
  columnId: string | null;
  userId: string | null;
  /** When it last changed (quick edits to one cell are merged into one entry). */
  at: string;
  meta: HistoryMeta;
  /** Whether "Undo this change" / "Restore" can still be done. */
  canRestore: boolean;
}

export const historyQuerySchema = z.object({
  rowId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  /** Older than this entry's time (pagination). */
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
