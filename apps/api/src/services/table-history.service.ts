import type { DataChange, Prisma } from "@prisma/client";
import {
  REMOVED_FILES_KEPT_DAYS,
  type CellValue,
  type CellValues,
  type ColumnOptions,
  type ColumnType,
  type FileRef,
  type HistoryEntryDTO,
  type HistoryKind,
  type HistoryMeta,
  type MergeDTO,
} from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import type { AccessClaims } from "../lib/tokens";
import { cellText, invalidValue, type Col, type Person } from "../lib/table-values";
import * as tables from "./tables.service";

/**
 * A table's history: who changed what, and what was there before, kept forever. Quick edits by one
 * person to one cell (within 2 minutes, nobody else in between) are one entry: "changed A → C".
 * Anyone who can edit the table can undo a cell change or bring back deleted rows and columns.
 */

const MERGE_MS = 2 * 60_000;
const LABELS = 5;

type Db = Pick<typeof prisma, "dataChange">;
/** Values are stored wrapped, so "empty" is a value too (a bare JSON null would mean "nothing stored"). */
const wrap = (v: CellValue | undefined) => ({ v: v ?? null }) as Prisma.InputJsonValue;
const unwrap = (j: Prisma.JsonValue | null): CellValue => ((j as { v?: CellValue } | null)?.v ?? null) as CellValue;
const same = (a: CellValue | undefined, b: CellValue | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const label = (columns: Col[], values: CellValues, people: Map<string, Person>) => (columns[0] ? cellText(columns[0], values[columns[0].id], people).slice(0, 80) : "");

type ColInfo = Col & { name: string };

/** Cells of one row changed: one entry per cell, merged with the same person's edit moments ago. */
export async function recordCells(
  db: Db,
  args: { userId: string; tableId: string; rowId: string; columns: ColInfo[]; people: Map<string, Person>; before: CellValues; after: CellValues; restored?: boolean },
) {
  const { userId, tableId, rowId, columns, people, before, after } = args;
  const byId = new Map(columns.map((c) => [c.id, c]));
  const rowLabel = label(columns, after, people) || label(columns, before, people);
  for (const columnId of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const b = before[columnId] ?? null;
    const a = after[columnId] ?? null;
    const col = byId.get(columnId);
    if (same(a, b) || !col) continue;
    const afterText = cellText(col, a, people);
    const latest = await db.dataChange.findFirst({ where: { tableId, rowId, columnId, kind: "cell" }, orderBy: { updatedAt: "desc" } });
    if (!args.restored && latest && latest.userId === userId && Date.now() - latest.updatedAt.getTime() < MERGE_MS && !(latest.meta as HistoryMeta).restored) {
      // Typing on: extend that entry. Back to where it started? Then nothing changed after all.
      if (same(unwrap(latest.before), a)) await db.dataChange.delete({ where: { id: latest.id } });
      else
        await db.dataChange.update({ where: { id: latest.id }, data: { after: wrap(a), meta: { ...(latest.meta as HistoryMeta), afterText, rowLabel } as Prisma.InputJsonValue } });
      continue;
    }
    const meta: HistoryMeta = { columnName: col.name, columnType: col.type, beforeText: cellText(col, b, people), afterText, rowLabel, ...(args.restored && { restored: true }) };
    await db.dataChange.create({ data: { tableId, rowId, columnId, kind: "cell", userId, before: wrap(b), after: wrap(a), meta: meta as Prisma.InputJsonValue } });
  }
}

export async function record(db: Db, tableId: string, userId: string, kind: HistoryKind, data: { rowId?: string; columnId?: string; before?: unknown; meta: HistoryMeta }) {
  await db.dataChange.create({
    data: { tableId, userId, kind, rowId: data.rowId, columnId: data.columnId, before: data.before as Prisma.InputJsonValue | undefined, meta: data.meta as Prisma.InputJsonValue },
  });
}

export const rowLabels = (columns: Col[], rows: { values: CellValues }[], people: Map<string, Person>) =>
  rows
    .slice(0, LABELS)
    .map((r) => label(columns, r.values, people))
    .filter(Boolean);

// ---------- Reading

type RowSnapshot = { id: string; position: number; values: CellValues };
type ColumnSnapshot = { column: { id: string; name: string; type: ColumnType; options: ColumnOptions; width: number; position: number }; values: Record<string, CellValue> };

export async function list(
  auth: AccessClaims,
  tableId: string,
  q: { rowId?: string; userId?: string; before?: string; limit: number },
): Promise<{ entries: HistoryEntryDTO[]; hasMore: boolean }> {
  await tables.findVisibleTable(auth, tableId);
  const changes = await prisma.dataChange.findMany({
    where: { tableId, ...(q.rowId && { rowId: q.rowId }), ...(q.userId && { userId: q.userId }), ...(q.before && { updatedAt: { lt: new Date(q.before) } }) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const [rows, columns, table] = await Promise.all([
    prisma.dataRow.findMany({ where: { tableId }, select: { id: true } }),
    prisma.dataColumn.findMany({ where: { tableId }, select: { id: true } }),
    prisma.dataTable.findUnique({ where: { id: tableId }, select: { merges: true } }),
  ]);
  const rowIds = new Set(rows.map((r) => r.id));
  const columnIds = new Set(columns.map((c) => c.id));
  const mergeIds = new Set(((table?.merges ?? []) as unknown as MergeDTO[]).map((m) => m.id));
  const canRestore = (c: DataChange) => {
    if (c.kind === "cell") return !!c.rowId && rowIds.has(c.rowId) && !!c.columnId && columnIds.has(c.columnId);
    if (c.kind === "rows:delete") return ((c.before as { rows?: RowSnapshot[] } | null)?.rows ?? []).some((r) => !rowIds.has(r.id));
    if (c.kind === "column:delete") return !!c.columnId && !columnIds.has(c.columnId);
    if (c.kind === "merge") return mergeIds.has((c.before as { mergeId?: string } | null)?.mergeId ?? "");
    return false;
  };
  return {
    entries: changes.slice(0, q.limit).map((c) => ({
      id: c.id,
      kind: c.kind as HistoryKind,
      rowId: c.rowId,
      columnId: c.columnId,
      userId: c.userId,
      at: c.updatedAt.toISOString(),
      meta: c.meta as HistoryMeta,
      canRestore: canRestore(c),
    })),
    hasMore: changes.length > q.limit,
  };
}

// ---------- Undo / restore

/** The files that still exist (a file out of every cell for REMOVED_FILES_KEPT_DAYS is deleted). */
async function existingFiles(tableId: string, values: CellValue[]) {
  const ids = values.flatMap((v) => (Array.isArray(v) ? v.filter((x): x is FileRef => typeof x === "object" && x !== null).map((f) => f.id) : []));
  if (!ids.length) return new Set<string>();
  return new Set((await prisma.dataFile.findMany({ where: { tableId, id: { in: ids }, status: "ready" }, select: { id: true } })).map((f) => f.id));
}
const withoutDeletedFiles = (v: CellValue, exists: Set<string>): CellValue => (v as FileRef[]).filter((f) => exists.has(f.id));
const FILE_GONE = `That file was deleted: files are kept for ${REMOVED_FILES_KEPT_DAYS} days after they're removed`;

/** Values that still fit the table as it is now (columns, options or files may have gone since). */
async function stillValid(tableId: string, values: CellValues) {
  const cols = new Map(
    (await prisma.dataColumn.findMany({ where: { tableId } })).map((c) => [c.id, { id: c.id, type: c.type as ColumnType, options: c.options as ColumnOptions }]),
  );
  const people = new Set((await prisma.user.findMany({ where: { active: true }, select: { id: true } })).map((u) => u.id));
  const files = await existingFiles(tableId, Object.values(values));
  const kept: CellValues = {};
  for (const [id, value] of Object.entries(values)) {
    const col = cols.get(id);
    if (!col) continue;
    let v = value;
    if (col.type === "multi" && Array.isArray(v)) v = (v as string[]).filter((x) => col.options.choices?.some((c) => c.id === x));
    if (col.type === "files" && Array.isArray(v)) v = withoutDeletedFiles(v, files);
    if (!invalidValue(col, v, people)) kept[id] = v;
  }
  return kept;
}

export async function restore(auth: AccessClaims, changeId: string) {
  const change = await prisma.dataChange.findUnique({ where: { id: changeId } });
  if (!change) throw notFound("Change");
  await tables.findVisibleTable(auth, change.tableId);

  if (change.kind === "cell" && change.rowId && change.columnId) {
    const values = await stillValid(change.tableId, { [change.columnId]: unwrap(change.before) });
    const before = unwrap(change.before);
    const after = values[change.columnId];
    // Files: whatever still exists comes back; nothing left means they were all deleted.
    if (Array.isArray(before) && before.length && Array.isArray(after) && !after.length && change.meta && (change.meta as HistoryMeta).columnType === "files")
      throw new HttpError(409, FILE_GONE, "cant_restore");
    if (!(change.columnId in values) && before !== null)
      throw new HttpError(409, "That old value doesn't fit the column any more (its option or person is gone)", "cant_restore");
    return { rows: [await tables.updateRow(auth, change.rowId, { values: { [change.columnId]: values[change.columnId] ?? null } }, { restored: true })] };
  }

  if (change.kind === "rows:delete") {
    const snapshot = (change.before as { rows?: RowSnapshot[] } | null)?.rows ?? [];
    const existing = new Set((await prisma.dataRow.findMany({ where: { id: { in: snapshot.map((r) => r.id) } }, select: { id: true } })).map((r) => r.id));
    const missing = snapshot.filter((r) => !existing.has(r.id));
    if (!missing.length) throw new HttpError(409, "Those rows are already back", "cant_restore");
    const rows = [];
    for (const r of missing) rows.push({ id: r.id, position: r.position, values: await stillValid(change.tableId, r.values) });
    return { rows: await tables.createRows(auth, change.tableId, { rows }, { restored: true }) };
  }

  if (change.kind === "column:delete" && change.columnId) {
    const snap = change.before as unknown as ColumnSnapshot;
    if (await prisma.dataColumn.count({ where: { id: change.columnId } })) throw new HttpError(409, "That column is already back", "cant_restore");
    let held = snap.values;
    if (snap.column.type === "files") {
      const files = await existingFiles(change.tableId, Object.values(held));
      held = Object.fromEntries(Object.entries(held).map(([rowId, v]) => [rowId, withoutDeletedFiles(v, files)]));
    }
    return tables.restoreColumn(auth, change.tableId, snap.column, held);
  }

  if (change.kind === "merge") {
    const { mergeId, cells } = change.before as unknown as { mergeId: string; cells: Record<string, CellValues> };
    const valid: Record<string, CellValues> = {};
    for (const [rowId, values] of Object.entries(cells)) valid[rowId] = { ...Object.fromEntries(Object.keys(values).map((k) => [k, null])), ...(await stillValid(change.tableId, values)) };
    return tables.undoMerge(auth, change.tableId, mergeId, valid);
  }

  throw new HttpError(400, "This change can't be undone", "cant_restore");
}
