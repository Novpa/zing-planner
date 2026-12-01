import { CHOICE_COLORS, type CellValue, type Choice, type ColumnDTO, type ColumnType } from "@orbit/shared";
import { cellRawText, cellValue, type People } from "./table-query";
import type { RowDTO } from "@orbit/shared";

/** Spreadsheet text in and out: CSV import/export, and pasting cells copied from Excel or Google Sheets. */

export const newTableId = () => "t" + crypto.randomUUID().replace(/-/g, "");

/** Splits CSV/TSV text into rows of cells (quotes, doubled quotes and line breaks inside quotes handled). */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const firstLine = src.slice(0, src.indexOf("\n") === -1 ? undefined : src.indexOf("\n"));
  const sep = delimiter ?? ([",", "\t", ";"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0] || ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const quote = (s: string, sep: string) => (/[",\n\r\t;]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s);

export function toDelimited(rows: string[][], sep = ","): string {
  return rows.map((r) => r.map((c) => quote(c, sep)).join(sep)).join("\r\n");
}

/** A view as CSV: its visible columns, its rows in its order. */
export function tableToCsv(columns: ColumnDTO[], rows: RowDTO[], people: People): string {
  return toDelimited([columns.map((c) => c.name), ...rows.map((r) => columns.map((c) => cellRawText(c, cellValue(c, r), people)))]);
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Text → cell values

const TRUE_WORDS = new Set(["yes", "y", "true", "1", "x", "✓", "✔", "checked", "done"]);
const FALSE_WORDS = new Set(["no", "n", "false", "0", ""]);

export function parseNumber(s: string): number | null {
  let t = s.replace(/\s/g, "").replace(/^[^\d.,-]+|[^\d.,]+$/g, "");
  // "1.234.567" or "1.234,50": dots group thousands (Indonesian/European style).
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) || /^-?\d+,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  if (!/^-?\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-03-05", "3/5/2026", "5 Mar 2026" → "2026-03-05"; null when it isn't a date. */
export function parseDate(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (iso) return `${iso[1]}-${pad(+iso[2])}-${pad(+iso[3])}`;
  if (!/[a-z]{3}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}/i.test(t)) return null; // plain numbers aren't dates
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * What a piece of text means in a column (typing, pasting, importing). Options that don't exist yet
 * are created and returned in `added`, so the caller can save them on the column first.
 */
export function valueFromText(col: ColumnDTO, text: string, people: Map<string, { name: string; email?: string }>, added: Choice[] = []): CellValue {
  const t = text.trim();
  if (!t) return null;
  switch (col.type) {
    case "number":
      return parseNumber(t);
    case "date":
      return parseDate(t);
    case "checkbox":
      return TRUE_WORDS.has(t.toLowerCase());
    case "select":
      return choiceFor(col, t, added);
    case "multi":
      return [
        ...new Set(
          t
            .split(/[,;\n]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((label) => choiceFor(col, label, added)),
        ),
      ];
    case "person": {
      const lower = t.toLowerCase();
      for (const [id, p] of people) if (p.name.toLowerCase() === lower || p.email?.toLowerCase() === lower) return id;
      return null;
    }
    case "files": // files are added by uploading, not by typing their names
    case "created_by":
    case "last_edited":
      return null;
    default:
      return t;
  }
}

function choiceFor(col: ColumnDTO, label: string, added: Choice[]): string {
  const all = [...(col.options.choices ?? []), ...added];
  const found = all.find((c) => c.label.toLowerCase() === label.toLowerCase());
  if (found) return found.id;
  const choice: Choice = { id: crypto.randomUUID().replace(/-/g, "").slice(0, 16), label: label.slice(0, 100), color: CHOICE_COLORS[all.length % CHOICE_COLORS.length] };
  added.push(choice);
  return choice.id;
}

// ---------- Import: guess each column's type from its values

const URL_RE = /^https?:\/\/\S+$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function guessType(values: string[]): ColumnType {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  if (!filled.length) return "text";
  const all = (test: (v: string) => boolean) => filled.every(test);
  if (all((v) => TRUE_WORDS.has(v.toLowerCase()) || FALSE_WORDS.has(v.toLowerCase())) && filled.some((v) => TRUE_WORDS.has(v.toLowerCase()))) return "checkbox";
  if (all((v) => parseNumber(v) !== null && !/^0\d/.test(v))) return "number";
  if (all((v) => parseDate(v) !== null)) return "date";
  if (all((v) => URL_RE.test(v))) return "url";
  if (all((v) => EMAIL_RE.test(v))) return "email";
  // Comma lists of repeating words → tags; a few repeating values → a select.
  const parts = filled.flatMap((v) => v.split(",").map((s) => s.trim()));
  const distinctParts = new Set(parts.map((p) => p.toLowerCase())).size;
  if (filled.some((v) => v.includes(",")) && distinctParts <= 30 && parts.length >= distinctParts * 2) return "multi";
  const distinct = new Set(filled.map((v) => v.toLowerCase())).size;
  if (distinct <= 12 && filled.length >= distinct * 2 && filled.every((v) => v.length <= 40)) return "select";
  return "text";
}

/** Number format guessed from how the numbers were written ("$1,200" → currency, "45%" → percent). */
export function guessNumberFormat(values: string[]): ColumnDTO["options"] {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  if (filled.length && filled.every((v) => v.endsWith("%"))) return { format: "percent" };
  const symbols: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", Rp: "IDR", "¥": "JPY" };
  for (const [sym, code] of Object.entries(symbols)) if (filled.length && filled.every((v) => v.startsWith(sym))) return { format: "currency", currency: code };
  return {};
}
