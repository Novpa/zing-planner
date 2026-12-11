import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { fileUrl, type CellValue, type ColumnType, type Feature, type FileRef } from "@orbit/shared";
import { notFound } from "../lib/http";
import type { LlmAttachment } from "../lib/llm";
import { prisma } from "../lib/prisma";
import { getStorage } from "../lib/storage";
import { cellText, type Col, type Person } from "../lib/table-values";
import type { AccessClaims } from "../lib/tokens";
import { toColumnDTO } from "../mappers/table.mapper";
import { findVisibleNote, visibleNoteWhere } from "./notes.service";
import { visibleSpaceWhere } from "./spaces.service";
import { findVisibleTable, visibleTableWhere } from "./tables.service";

/**
 * What Zing reads for reviews and strategy documents: tables, notes and files in table cells. Every
 * lookup goes through the same visibility rules as the app (private spaces stay private), and every
 * result carries an app link so answers can cite their sources.
 */

/** A problem the model can fix (wrong id, too many files): returned to it as `{ error }`. */
export class SourceError extends Error {}

const ROWS_PER_READ = 200;
/** Roughly what one tool result may add to the conversation (characters). */
const READ_BUDGET = 60_000;
const NOTE_BUDGET = 40_000;
/** Sent to the model as the file itself (it reads the pages / looks at the picture). */
const PDF_MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const TEXT_MAX_BYTES = 2 * 1024 * 1024;
/** Word and Excel files are unpacked here, so keep them modest. */
const OFFICE_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENTS_PER_QUESTION = 3;

const tableLink = (id: string, rowId?: string) => `/tables/${id}${rowId ? `?row=${rowId}` : ""}`;
const noteLink = (id: string) => `/notes/${id}`;
const day = (d: Date, tz: string) => format(new TZDate(d.getTime(), tz), "yyyy-MM-dd");

/** Spaces with their tables and notes (what's there to read). */
export async function listSources(auth: AccessClaims, features: readonly Feature[], tz: string) {
  const withNotes = features.includes("notes");
  const withTables = features.includes("tables");
  const spaces = await prisma.space.findMany({
    where: visibleSpaceWhere(auth),
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: {
      name: true,
      isPrivate: true,
      tables: { where: { archivedAt: null }, select: { id: true, name: true, updatedAt: true, _count: { select: { rows: true } } }, orderBy: { position: "asc" }, take: withTables ? 100 : 0 },
      notes: { where: { archivedAt: null }, select: { id: true, title: true, updatedAt: true }, orderBy: { updatedAt: "desc" }, take: withNotes ? 100 : 0 },
    },
  });
  return {
    spaces: spaces.map((s) => ({
      space: s.name,
      private: s.isPrivate,
      ...(withTables && {
        tables: s.tables.map((t) => ({ table_id: t.id, name: t.name, rows: t._count.rows, updated: day(t.updatedAt, tz), link: tableLink(t.id) })),
      }),
      ...(withNotes && { notes: s.notes.map((n) => ({ note_id: n.id, title: n.title || "Untitled", updated: day(n.updatedAt, tz), link: noteLink(n.id) })) }),
    })),
  };
}

/** Table names and row text, note titles and text, matching some words. */
export async function searchSources(auth: AccessClaims, features: readonly Feature[], q: string) {
  const query = q.trim().slice(0, 100);
  if (!query) throw new SourceError("Give some words to search for.");
  const contains = { contains: query, mode: "insensitive" as const };
  const visibleTables = { ...visibleTableWhere(auth), archivedAt: null };
  const [tables, rows, notes] = await Promise.all([
    features.includes("tables") ? prisma.dataTable.findMany({ where: { ...visibleTables, name: contains }, select: { id: true, name: true }, take: 10 }) : [],
    features.includes("tables")
      ? prisma.dataRow.findMany({ where: { text: contains, table: visibleTables }, select: { id: true, text: true, table: { select: { id: true, name: true } } }, take: 25, orderBy: { updatedAt: "desc" } })
      : [],
    features.includes("notes")
      ? prisma.note.findMany({
          where: { ...visibleNoteWhere(auth), archivedAt: null, OR: [{ title: contains }, { text: contains }] },
          select: { id: true, title: true, text: true },
          take: 15,
          orderBy: { updatedAt: "desc" },
        })
      : [],
  ]);
  const around = (text: string) => {
    const at = text.toLowerCase().indexOf(query.toLowerCase());
    return at < 0 ? text.slice(0, 160) : text.slice(Math.max(0, at - 60), at + query.length + 100);
  };
  return {
    tables: tables.map((t) => ({ table_id: t.id, name: t.name, link: tableLink(t.id) })),
    rows: rows.map((r) => ({ table_id: r.table.id, table: r.table.name, text: around(r.text), link: tableLink(r.table.id, r.id) })),
    notes: notes.map((n) => ({ note_id: n.id, title: n.title || "Untitled", text: around(n.text), link: noteLink(n.id) })),
  };
}

/** A cell for the model: text, numbers as numbers, files with ids it can pass to read_file. */
function cellForModel(col: Col, value: CellValue | undefined, people: Map<string, Person>) {
  if (value === undefined || value === null || value === "") return undefined;
  if (col.type === "files") return (value as FileRef[]).map((f) => ({ file: f.name, file_id: f.id, type: f.mime }));
  if (col.type === "number") return value;
  if (col.type === "checkbox") return value === true;
  return cellText(col, value, people) || undefined;
}

/** A table's columns and rows (a page at a time for big tables). */
export async function readTable(auth: AccessClaims, tableId: string, offset: number, tz: string) {
  await findVisibleTable(auth, tableId).catch(() => {
    throw new SourceError("No table with that id. Use list_sources or search_sources to find it.");
  });
  const table = await prisma.dataTable.findUniqueOrThrow({
    where: { id: tableId },
    include: { space: { select: { name: true } }, columns: { orderBy: { position: "asc" } }, _count: { select: { rows: true } } },
  });
  const users = await prisma.user.findMany({ select: { id: true, name: true, email: true } });
  const people = new Map(users.map((u) => [u.id, u]));
  const columns = table.columns.map(toColumnDTO);
  const start = Math.max(0, Math.floor(offset) || 0);
  const rows = await prisma.dataRow.findMany({ where: { tableId }, orderBy: { position: "asc" }, skip: start, take: ROWS_PER_READ });

  // Column names are the keys; two columns with one name get "(2)".
  const seen = new Map<string, number>();
  const keys = columns.map((c) => {
    const n = (seen.get(c.name) ?? 0) + 1;
    seen.set(c.name, n);
    return n > 1 ? `${c.name} (${n})` : c.name;
  });
  const auto = (type: ColumnType, r: (typeof rows)[number]) =>
    type === "created_by" ? people.get(r.createdById ?? "")?.name : type === "last_edited" ? day(r.updatedAt, tz) : undefined;

  const out: Record<string, unknown>[] = [];
  let size = 0;
  for (const [i, r] of rows.entries()) {
    const values = (r.values ?? {}) as Record<string, CellValue>;
    const row: Record<string, unknown> = { row: start + i + 1, row_link: tableLink(tableId, r.id) };
    columns.forEach((c, ci) => {
      const v = c.type === "created_by" || c.type === "last_edited" ? auto(c.type, r) : cellForModel(c, values[c.id], people);
      if (v !== undefined && !(Array.isArray(v) && !v.length)) row[keys[ci]] = typeof v === "string" && v.length > 2000 ? `${v.slice(0, 2000)}…` : v;
    });
    size += JSON.stringify(row).length;
    if (size > READ_BUDGET && out.length) break;
    out.push(row);
  }
  const next = start + out.length;
  return {
    table: table.name,
    space: table.space.name,
    link: tableLink(tableId),
    columns: columns.map((c, i) => ({
      name: keys[i],
      type: c.type,
      ...(c.options.choices?.length && { options: c.options.choices.map((o) => o.label) }),
      ...(c.type === "number" && c.options.format && c.options.format !== "plain" && { format: c.options.format }),
    })),
    total_rows: table._count.rows,
    rows: out,
    ...(next < table._count.rows && { next_offset: next, note: `Showing rows ${start + 1}–${next} of ${table._count.rows}. Call read_table again with offset ${next} for more.` }),
  };
}

/** Sums, averages, value counts… over every row, optionally per group: the way to review a big table. */
export async function tableStats(auth: AccessClaims, tableId: string, opts: { groupBy?: string; columns?: string[] }, tz: string) {
  await findVisibleTable(auth, tableId).catch(() => {
    throw new SourceError("No table with that id. Use list_sources or search_sources to find it.");
  });
  const table = await prisma.dataTable.findUniqueOrThrow({ where: { id: tableId }, include: { columns: { orderBy: { position: "asc" } }, rows: true } });
  const users = await prisma.user.findMany({ select: { id: true, name: true, email: true } });
  const people = new Map(users.map((u) => [u.id, u]));
  const columns = table.columns.map(toColumnDTO);
  const byName = (name: string) => {
    const col = columns.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    if (!col) throw new SourceError(`No column "${name}" in ${table.name}. Columns: ${columns.map((c) => c.name).join(", ")}.`);
    return col;
  };
  const picked = opts.columns?.length ? opts.columns.map(byName) : columns;
  const group = opts.groupBy ? byName(opts.groupBy) : null;

  // Each cell as one or more plain values: numbers stay numbers, everything else is its text.
  const valuesOf = (col: (typeof columns)[number], r: (typeof table.rows)[number]): (string | number)[] => {
    if (col.type === "created_by") return [people.get(r.createdById ?? "")?.name ?? ""].filter(Boolean);
    if (col.type === "last_edited") return [day(r.updatedAt, tz)];
    const v = ((r.values ?? {}) as Record<string, CellValue>)[col.id];
    if (v === undefined || v === null || v === "") return [];
    if (col.type === "number") return [v as number];
    if (col.type === "multi") return (v as string[]).map((id) => col.options.choices?.find((c) => c.id === id)?.label ?? "").filter(Boolean);
    if (col.type === "checkbox") return [v ? "Yes" : "No"];
    if (col.type === "files") return [`${(v as FileRef[]).length} file(s)`];
    const text = cellText(col, v, people);
    return text ? [text] : [];
  };
  const round = (x: number) => Math.round(x * 100) / 100;

  function describe(col: (typeof columns)[number], rows: typeof table.rows, top = 15) {
    const values = rows.flatMap((r) => valuesOf(col, r));
    const filled = rows.filter((r) => valuesOf(col, r).length).length;
    const base = { filled: `${filled}/${rows.length}` };
    if (col.type === "number") {
      const nums = values as number[];
      if (!nums.length) return base;
      const sum = nums.reduce((a, b) => a + b, 0);
      const sorted = [...nums].sort((a, b) => a - b);
      return { ...base, sum: round(sum), avg: round(sum / nums.length), median: round(sorted[Math.floor(sorted.length / 2)]), min: sorted[0], max: sorted.at(-1) };
    }
    if (col.type === "date" || col.type === "last_edited") {
      const dates = (values as string[]).sort();
      return dates.length ? { ...base, earliest: dates[0], latest: dates.at(-1) } : base;
    }
    const counts = new Map<string, number>();
    for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    // Free text with mostly different values: counting them says nothing, so just say how varied it is.
    if (col.type === "text" && counts.size > 30) return { ...base, distinct_values: counts.size, examples: sorted.slice(0, 5).map(([v]) => v.slice(0, 80)) };
    return { ...base, distinct_values: counts.size, counts: Object.fromEntries(sorted.slice(0, top).map(([v, c]) => [v.slice(0, 80), c])) };
  }

  const result: Record<string, unknown> = { table: table.name, link: tableLink(tableId), total_rows: table.rows.length };
  if (!group) {
    result.columns = Object.fromEntries(picked.map((c) => [c.name, { type: c.type, ...describe(c, table.rows) }]));
    return result;
  }
  const groups = new Map<string, typeof table.rows>();
  for (const r of table.rows) for (const key of valuesOf(group, r).length ? valuesOf(group, r) : ["(empty)"]) groups.set(String(key), [...(groups.get(String(key)) ?? []), r]);
  const largest = [...groups].sort((a, b) => b[1].length - a[1].length);
  const others = picked.filter((c) => c.id !== group.id);
  result.grouped_by = group.name;
  result.groups = largest.slice(0, 40).map(([key, rows]) => ({
    [group.name]: key,
    rows: rows.length,
    ...Object.fromEntries(others.map((c) => [c.name, describe(c, rows, 5)])),
  }));
  if (largest.length > 40) result.note = `Showing the 40 largest of ${largest.length} groups.`;
  if (JSON.stringify(result).length > READ_BUDGET) {
    throw new SourceError(`That's too much at once (${others.length} columns × ${largest.length} groups). Pass "columns" with the few that matter.`);
  }
  return result;
}

/** A note's full text. */
export async function readNote(auth: AccessClaims, noteId: string, tz: string) {
  const note = await findVisibleNote(auth, noteId).catch(() => {
    throw new SourceError("No note with that id. Use list_sources or search_sources to find it.");
  });
  const [space, children] = await Promise.all([
    prisma.space.findUnique({ where: { id: note.spaceId }, select: { name: true } }),
    prisma.note.findMany({ where: { parentId: note.id, archivedAt: null }, select: { id: true, title: true }, orderBy: { position: "asc" } }),
  ]);
  return {
    title: note.title || "Untitled",
    space: space?.name,
    updated: day(note.updatedAt, tz),
    link: noteLink(note.id),
    text: note.text.length > NOTE_BUDGET ? `${note.text.slice(0, NOTE_BUDGET)}\n…(cut here: the note is longer)` : note.text || "(empty)",
    ...(children.length && { sub_pages: children.map((c) => ({ note_id: c.id, title: c.title || "Untitled" })) }),
  };
}

const TEXT_MIME = /^(text\/[\w.+-]+|application\/(json|xml|x-ndjson|csv|x-yaml|yaml))$/i;
const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const EXCEL_MIME = /^application\/vnd\.(openxmlformats-officedocument\.spreadsheetml\.sheet|ms-excel\.sheet\.macroenabled\.12)$/i;

const cut = (text: string, what: string) => (text.length > READ_BUDGET ? `${text.slice(0, READ_BUDGET)}\n…(cut here: the ${what} is longer)` : text);

/** A cell as text: formulas give their result, dates a date. */
function excelCell(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== "object") return String(value);
  if ("result" in value) return excelCell(value.result as ExcelJS.CellValue);
  if ("richText" in value) return value.richText.map((t) => t.text).join("");
  if ("text" in value) return String(value.text);
  if ("error" in value) return String(value.error);
  return "";
}

/** Every sheet as lines of tab-separated cells, with sizes, until the budget runs out. */
async function excelText(data: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data as unknown as ArrayBuffer);
  const parts: string[] = [];
  let size = 0;
  for (const sheet of book.worksheets) {
    const lines: string[] = [];
    sheet.eachRow((row) => {
      const cells = (row.values as ExcelJS.CellValue[]).slice(1).map((v) => excelCell(v).replace(/[\t\n]+/g, " "));
      lines.push(cells.join("\t"));
    });
    const block = `## Sheet "${sheet.name}" (${lines.length} rows, tab-separated)\n${lines.join("\n")}`;
    parts.push(block);
    size += block.length;
    if (size > READ_BUDGET) break;
  }
  return parts.join("\n\n");
}
const IMAGE_MIME = /^image\/(png|jpe?g|webp|gif)$/i;

/**
 * A file from a table cell. Text files come back as text; PDFs and images are attached to the
 * conversation for the model to read itself (`attach`).
 */
export async function readFile(auth: AccessClaims, fileId: string, attach: (file: LlmAttachment) => boolean) {
  const store = getStorage();
  if (!store) throw new SourceError("File storage isn't set up on this server, so files can't be read.");
  const file = await prisma.dataFile.findFirst({ where: { id: fileId, status: "ready" } });
  if (!file) throw new SourceError("No file with that id. File ids come from read_table.");
  await findVisibleTable(auth, file.tableId).catch(() => {
    throw notFound("File");
  });
  const info = { file: file.name, type: file.mime, link: fileUrl(file.id) };
  const mime = file.mime.toLowerCase();
  const tooBig = (max: number) => new SourceError(`${file.name} is too big to read (over ${max / 1024 / 1024} MB).`);

  if (TEXT_MIME.test(mime) || /\.(txt|md|csv|tsv|json|log)$/i.test(file.name)) {
    if (file.size > TEXT_MAX_BYTES) throw tooBig(TEXT_MAX_BYTES);
    return { ...info, text: cut((await store.read(file.key)).toString("utf8"), "file") };
  }
  const isWord = mime === WORD_MIME || /\.docx$/i.test(file.name);
  if (isWord || EXCEL_MIME.test(mime) || /\.xls[xm]$/i.test(file.name)) {
    if (file.size > OFFICE_MAX_BYTES) throw tooBig(OFFICE_MAX_BYTES);
    const data = await store.read(file.key);
    try {
      const text = isWord ? (await mammoth.extractRawText({ buffer: data })).value.replace(/\n{3,}/g, "\n\n").trim() : await excelText(data);
      return { ...info, text: cut(text || "(no text in this file)", "file") };
    } catch {
      throw new SourceError(`${file.name} couldn't be opened. It may be damaged or password-protected.`);
    }
  }
  const isPdf = mime === "application/pdf";
  if (isPdf || IMAGE_MIME.test(mime)) {
    if (file.size > (isPdf ? PDF_MAX_BYTES : IMAGE_MAX_BYTES)) throw tooBig(isPdf ? PDF_MAX_BYTES : IMAGE_MAX_BYTES);
    const data = await store.read(file.key);
    if (!attach({ name: file.name, mime, data: data.toString("base64") })) {
      throw new SourceError(`I can read up to ${ATTACHMENTS_PER_QUESTION} PDFs or images per question. Summarise what you have, then the user can ask about the rest.`);
    }
    return { ...info, note: "The file is attached right after these results." };
  }
  throw new SourceError(`${file.name} is a ${file.name.split(".").pop()?.toUpperCase() ?? mime} file. Zing can read PDFs, images, Word (.docx), Excel (.xlsx) and text files (txt, csv, md, json). Older .doc/.xls files need saving in the newer format first.`);
}

/** Where a strategy document goes: a space the user can see, by name. */
export async function resolveSpace(auth: AccessClaims, name: string) {
  const spaces = await prisma.space.findMany({ where: visibleSpaceWhere(auth), select: { id: true, name: true }, orderBy: { position: "asc" } });
  const q = name.trim().toLowerCase();
  const exact = spaces.filter((s) => s.name.toLowerCase() === q);
  const matches = exact.length ? exact : spaces.filter((s) => s.name.toLowerCase().includes(q));
  if (matches.length === 1) return matches[0];
  const all = spaces.map((s) => s.name).join(", ") || "none";
  if (!matches.length) {
    throw new SourceError(`The user has no access to a space called "${name}" (it may not exist, or it's private). Spaces they can see: ${all}. Don't guess about other spaces.`);
  }
  throw new SourceError(`"${name}" matches several spaces: ${matches.map((s) => s.name).join(", ")}. Ask the user which one.`);
}
