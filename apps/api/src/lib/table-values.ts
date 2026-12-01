import { randomBytes } from "node:crypto";
import { AUTO_COLUMN_TYPES, CHOICE_COLORS, cellValueSchemas, type CellValue, type CellValues, type Choice, type ColumnOptions, type ColumnType, type FileRef } from "@orbit/shared";

/** Cell values: checking what people type, converting when a column changes type, and the search text. */

export type Col = { id: string; type: ColumnType; options: ColumnOptions };
export type Person = { id: string; name: string; email: string };

export const newChoiceId = () => randomBytes(8).toString("hex");

const isEmpty = (v: CellValue | undefined) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Why a value can't go in this column, or null when it's fine (empty is always fine). */
export function invalidValue(col: Col, value: CellValue, people: Set<string>): string | null {
  if (isEmpty(value)) return null;
  if (AUTO_COLUMN_TYPES.includes(col.type)) return "This column fills itself in";
  const parsed = cellValueSchemas[col.type].safeParse(value);
  if (!parsed.success) return parsed.error.issues[0]?.message ?? "Invalid value";
  const choices = new Set((col.options.choices ?? []).map((c) => c.id));
  if (col.type === "select" && !choices.has(value as string)) return "Unknown option";
  if (col.type === "multi" && !(value as string[]).every((id) => choices.has(id))) return "Unknown tag";
  if (col.type === "person" && !people.has(value as string)) return "Unknown person";
  return null;
}

/** Empty values aren't stored. */
export function compact(values: CellValues): CellValues {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => !isEmpty(v)));
}

const choiceLabel = (col: Col, id: string) => col.options.choices?.find((c) => c.id === id)?.label;

/** A cell as plain text (search, and converting to text columns). */
export function cellText(col: Col, value: CellValue | undefined, people: Map<string, Person>): string {
  if (isEmpty(value)) return "";
  switch (col.type) {
    case "select":
      return choiceLabel(col, value as string) ?? "";
    case "multi":
      return (value as string[])
        .map((id) => choiceLabel(col, id))
        .filter(Boolean)
        .join(", ");
    case "checkbox":
      return value ? "Yes" : "";
    case "person":
      return people.get(value as string)?.name ?? "";
    case "files":
      return (value as FileRef[]).map((f) => f.name).join(", ");
    default:
      return String(value);
  }
}

/** Every cell's text in one string, for ⌘K search. */
export function rowText(columns: Col[], values: CellValues, people: Map<string, Person>) {
  return columns
    .map((c) => cellText(c, values[c.id], people))
    .filter(Boolean)
    .join(" · ")
    .slice(0, 20_000);
}

const TRUE_WORDS = new Set(["yes", "y", "true", "1", "x", "✓", "✔", "done", "checked"]);

/** "1,234.50", "$12", "45%" → a number. */
function parseNumber(s: string): number | null {
  let t = s.replace(/\s/g, "").replace(/^[^\d.,-]+|[^\d.,]+$/g, "");
  // "1.234.567" or "1.234,50": dots group thousands (Indonesian/European style).
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) || /^-?\d+,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  if (!/^-?\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** "2026-03-05", "3/5/2026", "March 5, 2026" → "2026-03-05". */
export function parseDate(s: string): string | null {
  const trimmed = s.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const t = Date.parse(trimmed);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Moves a column to a new type, keeping what makes sense: numbers parsed out of text, text turned into
 * options (new ones are added to `to.options.choices`), tags split on commas, names matched to people.
 */
export function convertValue(value: CellValue | undefined, from: Col, to: Col, people: Map<string, Person>): CellValue {
  if (isEmpty(value) || AUTO_COLUMN_TYPES.includes(to.type)) return null;
  if (from.type === to.type) return value!;
  // Select ⇄ tags keep their options.
  if ((from.type === "select" || from.type === "multi") && (to.type === "select" || to.type === "multi")) {
    const ids = from.type === "select" ? [value as string] : (value as string[]);
    return to.type === "select" ? (ids[0] ?? null) : ids;
  }
  const text = cellText(from, value, people);
  const labels = from.type === "multi" ? text.split(", ") : to.type === "multi" ? text.split(",") : [text];

  switch (to.type) {
    case "text":
    case "url":
    case "email":
    case "phone":
      return text || null;
    case "number":
      return from.type === "checkbox" ? (value ? 1 : 0) : parseNumber(text);
    case "date":
      return parseDate(text);
    case "checkbox":
      return typeof value === "number" ? value !== 0 : TRUE_WORDS.has(text.trim().toLowerCase());
    case "select":
    case "multi": {
      const ids = labels
        .map((l) => l.trim())
        .filter(Boolean)
        .map((label) => choiceFor(to, label));
      return to.type === "select" ? (ids[0] ?? null) : [...new Set(ids)];
    }
    case "person": {
      const t = text.trim().toLowerCase();
      for (const p of people.values()) if (p.name.toLowerCase() === t || p.email.toLowerCase() === t || p.id === value) return p.id;
      return null;
    }
    default:
      return null;
  }
}

/** The option with this label, created when missing (colours cycle). */
function choiceFor(col: Col, label: string): string {
  const choices = (col.options.choices ??= []);
  const existing = choices.find((c) => c.label.toLowerCase() === label.toLowerCase());
  if (existing) return existing.id;
  const choice: Choice = { id: newChoiceId(), label: label.slice(0, 100), color: CHOICE_COLORS[choices.length % CHOICE_COLORS.length] };
  choices.push(choice);
  return choice.id;
}
