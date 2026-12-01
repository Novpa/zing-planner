import type { CellValue, ColumnDTO, ColumnType, FileRef, FilterOp, RowDTO, ViewConfig } from "@orbit/shared";

/**
 * Everything a table view does to its rows (search, filters, sorting, grouping), in the browser:
 * tables hold at most a few thousand rows, so this is instant and needs no server round trip.
 */

export type People = Map<string, { name: string }>;
type Filter = ViewConfig["filters"][number];

/** A cell's value, including the columns Zing Planner fills in from the row itself. */
export function cellValue(col: ColumnDTO, row: RowDTO): CellValue {
  if (col.type === "created_by") return row.createdById;
  if (col.type === "last_edited") return row.updatedAt;
  return row.values[col.id] ?? null;
}

export const isEmptyValue = (v: CellValue | undefined) => v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);

const choice = (col: ColumnDTO, id: string) => col.options.choices?.find((c) => c.id === id);

/** How a number column shows its value. */
export function formatNumber(col: ColumnDTO, n: number) {
  const { format = "plain", currency = "USD", decimals } = col.options;
  if (format === "percent") return `${n.toLocaleString(undefined, { maximumFractionDigits: decimals ?? 2 })}%`;
  if (format === "currency") {
    try {
      return n.toLocaleString(undefined, { style: "currency", currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals ?? 2 });
    } catch {
      return `${currency} ${n.toLocaleString()}`;
    }
  }
  return n.toLocaleString(undefined, { maximumFractionDigits: decimals ?? 10 });
}

/** A cell as plain text: search, copy, CSV export, and anything that just needs the words. */
export function cellText(col: ColumnDTO, value: CellValue | undefined, people: People): string {
  if (isEmptyValue(value)) return "";
  switch (col.type) {
    case "number":
      return typeof value === "number" ? formatNumber(col, value) : String(value);
    case "select":
      return choice(col, value as string)?.label ?? "";
    case "multi":
      return (value as string[])
        .map((id) => choice(col, id)?.label)
        .filter(Boolean)
        .join(", ");
    case "checkbox":
      return value ? "Yes" : "";
    case "person":
    case "created_by":
      return people.get(value as string)?.name ?? "";
    case "files":
      return (value as FileRef[]).map((f) => f.name).join(", ");
    case "last_edited":
      return new Date(value as string).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    default:
      return String(value);
  }
}

/** Raw text for copying and CSV (numbers without formatting, so they paste back as numbers). */
export function cellRawText(col: ColumnDTO, value: CellValue | undefined, people: People): string {
  if (col.type === "number" && typeof value === "number") return String(value);
  if (col.type === "checkbox") return value ? "Yes" : "";
  return cellText(col, value, people);
}

// ---------- Search

export function matchesSearch(columns: ColumnDTO[], row: RowDTO, q: string, people: People) {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return columns.some((c) => cellText(c, cellValue(c, row), people).toLowerCase().includes(needle));
}

// ---------- Filters

/** The conditions that make sense for each column type, in menu order. */
export const FILTER_OPS_FOR: Record<ColumnType, FilterOp[]> = {
  text: ["contains", "not_contains", "is", "is_not", "empty", "not_empty"],
  url: ["contains", "not_contains", "empty", "not_empty"],
  email: ["contains", "not_contains", "empty", "not_empty"],
  phone: ["contains", "not_contains", "empty", "not_empty"],
  number: ["is", "is_not", "gt", "lt", "empty", "not_empty"],
  date: ["is", "before", "after", "empty", "not_empty"],
  select: ["is", "is_not", "empty", "not_empty"],
  multi: ["contains", "not_contains", "empty", "not_empty"],
  checkbox: ["checked", "unchecked"],
  person: ["is", "is_not", "empty", "not_empty"],
  files: ["contains", "not_contains", "empty", "not_empty"],
  created_by: ["is", "is_not"],
  last_edited: ["is", "before", "after"],
};

export const FILTER_OP_LABELS: Record<FilterOp, string> = {
  is: "is",
  is_not: "is not",
  contains: "contains",
  not_contains: "doesn't contain",
  empty: "is empty",
  not_empty: "is not empty",
  gt: "is more than",
  lt: "is less than",
  before: "is before",
  after: "is after",
  checked: "is checked",
  unchecked: "is not checked",
};

/** Conditions that don't need a value typed in. */
export const opNeedsValue = (op: FilterOp) => !["empty", "not_empty", "checked", "unchecked"].includes(op);

const day = (v: string) => v.slice(0, 10);
/** "last edited" is a timestamp: compare the local calendar day. */
const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function matchesFilter(col: ColumnDTO, row: RowDTO, f: Filter, people: People): boolean {
  const value = cellValue(col, row);
  if (f.op === "empty") return isEmptyValue(value);
  if (f.op === "not_empty") return !isEmptyValue(value);
  if (f.op === "checked") return value === true;
  if (f.op === "unchecked") return value !== true;
  // A condition still being set up (no value yet) doesn't hide anything.
  if (f.value === null || f.value === undefined || f.value === "") return true;

  switch (col.type) {
    case "number": {
      const n = Number(f.value);
      if (typeof value !== "number") return f.op === "is_not";
      return f.op === "is" ? value === n : f.op === "is_not" ? value !== n : f.op === "gt" ? value > n : f.op === "lt" ? value < n : true;
    }
    case "date":
    case "last_edited": {
      if (isEmptyValue(value)) return false;
      const d = col.type === "date" ? day(value as string) : localDay(value as string);
      const target = day(String(f.value));
      return f.op === "is" ? d === target : f.op === "before" ? d < target : f.op === "after" ? d > target : true;
    }
    case "select":
    case "person":
    case "created_by":
      return f.op === "is" ? value === f.value : f.op === "is_not" ? value !== f.value : true;
    case "multi": {
      const has = Array.isArray(value) && (value as string[]).includes(String(f.value));
      return f.op === "contains" ? has : f.op === "not_contains" ? !has : true;
    }
    default: {
      const text = cellText(col, value, people).toLowerCase();
      const needle = String(f.value).toLowerCase();
      if (f.op === "contains") return text.includes(needle);
      if (f.op === "not_contains") return !text.includes(needle);
      if (f.op === "is") return text === needle;
      if (f.op === "is_not") return text !== needle;
      return true;
    }
  }
}

// ---------- Sorting

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Orders two non-empty values of one column (empties are handled by the caller: always last). */
function compare(col: ColumnDTO, a: CellValue, b: CellValue, people: People): number {
  switch (col.type) {
    case "number":
      return (a as number) - (b as number);
    case "checkbox":
      return Number(a) - Number(b);
    case "date":
    case "last_edited":
      return String(a).localeCompare(String(b));
    case "select":
    case "multi": {
      // By the options' own order (how people arranged them), not alphabetically.
      const order = new Map((col.options.choices ?? []).map((c, i) => [c.id, i]));
      const first = (v: CellValue) => order.get(Array.isArray(v) ? (v as string[])[0] : (v as string)) ?? Infinity;
      return first(a) - first(b) || (Array.isArray(a) && Array.isArray(b) ? a.length - b.length : 0);
    }
    default:
      return collator.compare(cellText(col, a, people), cellText(col, b, people));
  }
}

export function sortRows(rows: RowDTO[], columns: ColumnDTO[], sorts: ViewConfig["sorts"], people: People): RowDTO[] {
  const active = sorts.map((s) => ({ ...s, col: columns.find((c) => c.id === s.columnId) })).filter((s) => s.col);
  if (!active.length) return [...rows].sort((a, b) => a.position - b.position);
  return [...rows].sort((ra, rb) => {
    for (const { col, dir } of active) {
      const a = cellValue(col!, ra);
      const b = cellValue(col!, rb);
      const ea = isEmptyValue(a) && col!.type !== "checkbox";
      const eb = isEmptyValue(b) && col!.type !== "checkbox";
      if (ea || eb) {
        if (ea && eb) continue;
        return ea ? 1 : -1; // empty cells last, whichever direction
      }
      const c = compare(col!, a, b, people);
      if (c) return dir === "asc" ? c : -c;
    }
    return ra.position - rb.position;
  });
}

// ---------- Grouping

/** Columns rows can be grouped by (one value per row). */
export const GROUPABLE: ColumnType[] = ["select", "person", "checkbox", "created_by", "text", "date"];

export interface RowGroup {
  key: string;
  label: string;
  /** Select options bring their colour. */
  color: string | null;
  rows: RowDTO[];
}

export function groupRows(rows: RowDTO[], col: ColumnDTO, people: People): RowGroup[] {
  const groups = new Map<string, RowGroup>();
  if (col.type === "select") for (const c of col.options.choices ?? []) groups.set(c.id, { key: c.id, label: c.label, color: c.color, rows: [] });
  if (col.type === "checkbox") {
    groups.set("true", { key: "true", label: "Checked", color: null, rows: [] });
    groups.set("false", { key: "false", label: "Not checked", color: null, rows: [] });
  }
  const empty: RowGroup = { key: "", label: `No ${col.name}`, color: null, rows: [] };
  for (const row of rows) {
    const value = cellValue(col, row);
    if (col.type === "checkbox") {
      groups.get(String(value === true))!.rows.push(row);
      continue;
    }
    if (isEmptyValue(value)) {
      empty.rows.push(row);
      continue;
    }
    const key = col.type === "date" ? day(value as string) : String(value);
    if (!groups.has(key)) groups.set(key, { key, label: cellText(col, value, people) || key, color: null, rows: [] });
    groups.get(key)!.rows.push(row);
  }
  const list = [...groups.values()].filter((g) => g.rows.length || col.type === "select");
  if (col.type !== "select" && col.type !== "checkbox") list.sort((a, b) => collator.compare(a.label, b.label));
  return empty.rows.length ? [...list, empty] : list;
}

// ---------- The whole view

/** The rows a view shows, in order: search, then filters (all must match), then sorting. */
export function applyView(rows: RowDTO[], columns: ColumnDTO[], config: ViewConfig, search: string, people: People): RowDTO[] {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const filters = config.filters.filter((f) => byId.has(f.columnId));
  const kept = rows.filter((r) => matchesSearch(columns, r, search, people) && filters.every((f) => matchesFilter(byId.get(f.columnId)!, r, f, people)));
  return sortRows(kept, columns, config.sorts, people);
}
