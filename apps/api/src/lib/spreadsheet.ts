import ExcelJS from "exceljs";
import { TABLE_MAX_COLUMNS, TABLE_MAX_ROWS, type SpreadsheetSheetDTO } from "@orbit/shared";

/** A cell as text: formulas give their result, dates a date. */
export function excelCell(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== "object") return String(value);
  if ("result" in value) return excelCell(value.result as ExcelJS.CellValue);
  if ("richText" in value) return value.richText.map((t) => t.text).join("");
  if ("text" in value) return String(value.text);
  if ("error" in value) return String(value.error);
  return "";
}

/** "B2" → [row, column], both from 0. */
function address(ref: string): [number, number] {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(ref.trim());
  if (!m) return [-1, -1];
  const col = [...m[1].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  return [Number(m[2]) - 1, col - 1];
}

/**
 * Every sheet of an .xlsx as text cells plus its merged blocks ("A1:B3"). A merged block's value is
 * only in its top-left cell (the others read empty), as Excel stores it. Capped at a table's size.
 */
export async function readSpreadsheet(data: Buffer): Promise<SpreadsheetSheetDTO[]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data as unknown as ArrayBuffer);
  return book.worksheets.map((sheet) => {
    const height = Math.min(sheet.actualRowCount ? sheet.rowCount : 0, TABLE_MAX_ROWS + 1);
    const width = Math.min(sheet.columnCount, TABLE_MAX_COLUMNS);
    const cells: string[][] = [];
    for (let r = 1; r <= height; r++) {
      const row = sheet.getRow(r);
      const line: string[] = [];
      for (let c = 1; c <= width; c++) {
        const cell = row.getCell(c);
        line.push(cell.type === ExcelJS.ValueType.Merge ? "" : excelCell(cell.value));
      }
      cells.push(line);
    }
    // Trailing empty rows (formatting left behind) aren't data.
    while (cells.length && cells[cells.length - 1].every((v) => !v.trim())) cells.pop();
    const merges = ((sheet.model as { merges?: string[] }).merges ?? [])
      .map((range) => {
        const [a, b = a] = range.split(":");
        const [r0, c0] = address(a);
        const [r1, c1] = address(b);
        return { r0: Math.min(r0, r1), r1: Math.max(r0, r1), c0: Math.min(c0, c1), c1: Math.max(c0, c1) };
      })
      .filter((m) => m.r0 >= 0 && m.c0 >= 0 && m.r0 < cells.length && m.c0 < width)
      .map((m) => ({ ...m, r1: Math.min(m.r1, cells.length - 1), c1: Math.min(m.c1, width - 1) }));
    return { name: sheet.name, cells, merges };
  });
}
