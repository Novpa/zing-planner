import type { ColumnType, MergeDTO } from "./tables";
import { NOT_MERGEABLE } from "./tables";

/** A merge as drawn: where it sits among the rows and columns on screen (inclusive indexes). */
export interface MergeBlock {
  merge: MergeDTO;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** Index range of `ids` in `order`, if they're all there and side by side. */
function span(ids: string[], index: Map<string, number>): [number, number] | null {
  const at = ids.map((id) => index.get(id));
  if (at.some((i) => i === undefined)) return null;
  const min = Math.min(...(at as number[]));
  const max = Math.max(...(at as number[]));
  return max - min + 1 === ids.length ? [min, max] : null;
}

/** The merges that can be drawn for rows and columns shown in this order (others show as plain cells). */
export function resolveMerges(merges: MergeDTO[], rowIds: string[], columnIds: string[]): MergeBlock[] {
  const rows = new Map(rowIds.map((id, i) => [id, i]));
  const cols = new Map(columnIds.map((id, i) => [id, i]));
  const blocks: MergeBlock[] = [];
  for (const merge of merges) {
    const r = span(merge.rowIds, rows);
    const c = span(merge.columnIds, cols);
    if (r && c) blocks.push({ merge, r0: r[0], r1: r[1], c0: c[0], c1: c[1] });
  }
  return blocks;
}

/** Which block covers each cell, by `row:column` index. */
export function blockIndex(blocks: MergeBlock[]): Map<string, MergeBlock> {
  const map = new Map<string, MergeBlock>();
  for (const b of blocks) for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) map.set(`${r}:${c}`, b);
  return map;
}

export const mergesOverlap = (a: Pick<MergeDTO, "rowIds" | "columnIds">, b: Pick<MergeDTO, "rowIds" | "columnIds">) =>
  a.rowIds.some((id) => b.rowIds.includes(id)) && a.columnIds.some((id) => b.columnIds.includes(id));

/**
 * After rows or columns were deleted, moved or changed type: deleted ones leave their merges (which
 * shrink), and a merge that's no longer side by side in the table's order, holds a column that
 * can't be merged, or is down to one cell, goes. Its cells keep their values either way.
 */
export function pruneMerges(merges: MergeDTO[], rowIds: string[], columns: { id: string; type: ColumnType }[]): MergeDTO[] {
  const rows = new Map(rowIds.map((id, i) => [id, i]));
  const cols = new Map(columns.map((c, i) => [c.id, i]));
  const types = new Map(columns.map((c) => [c.id, c.type]));
  const kept: MergeDTO[] = [];
  for (const m of merges) {
    const next = { ...m, rowIds: m.rowIds.filter((id) => rows.has(id)), columnIds: m.columnIds.filter((id) => cols.has(id)) };
    if (next.rowIds.length * next.columnIds.length < 2) continue;
    if (next.columnIds.some((id) => NOT_MERGEABLE.includes(types.get(id)!))) continue;
    if (!span(next.rowIds, rows) || !span(next.columnIds, cols)) continue;
    // Keep the lists in table order: the first row and column hold the value.
    next.rowIds.sort((a, b) => rows.get(a)! - rows.get(b)!);
    next.columnIds.sort((a, b) => cols.get(a)! - cols.get(b)!);
    kept.push(next);
  }
  return kept;
}
