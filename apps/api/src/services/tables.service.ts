import { randomUUID } from "node:crypto";
import type { DataColumn, DataRow, Prisma } from "@prisma/client";
import {
  mergesOverlap,
  NOT_MERGEABLE,
  pruneMerges,
  emptyViewConfig,
  COLUMN_TYPES,
  POSITION_STEP,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
  type CellValue,
  type CellValues,
  type ColumnType,
  type CreateColumnInput,
  type CreateMergeInput,
  type CreateRowsInput,
  type CreateTableInput,
  type CreateViewInput,
  type FileRef,
  type MergeDTO,
  type TableChange,
  type TableSearchHitDTO,
  type UpdateColumnInput,
  type UpdateRowInput,
  type UpdateTableInput,
  type UpdateViewInput,
} from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import { broadcast, emitToTable } from "../lib/realtime";
import { currentCompanyId } from "../lib/tenant";
import type { AccessClaims } from "../lib/tokens";
import { compact, convertValue, invalidValue, rowText, type Col, type Person } from "../lib/table-values";
import { readSpreadsheet } from "../lib/spreadsheet";
import { tableSummarySelect, toColumnDTO, toRowDTO, toTableDTO, toTableSummaryDTO, toViewDTO } from "../mappers/table.mapper";
import { resolveListPlace, visibleSpaceWhere } from "./spaces.service";
import * as history from "./table-history.service";
import { checkFileRefs, removeTableFiles } from "./table-files.service";
import { activeCompany, hasFeature } from "./companies.service";

/**
 * Tables (custom databases) inside spaces. Whoever can see the space can see and edit its tables,
 * columns included; archiving is for the creator or an admin/manager, like notes.
 */

const DEFAULT_COLUMNS: { name: string; type: ColumnType }[] = [
  { name: "Name", type: "text" },
  { name: "Tags", type: "multi" },
  { name: "Notes", type: "text" },
];
const STARTER_ROWS = 3;

export const visibleTableWhere = (auth: Pick<AccessClaims, "sub">): Prisma.DataTableWhereInput => ({ space: visibleSpaceWhere(auth) });

export async function findVisibleTable(auth: Pick<AccessClaims, "sub">, id: string, { archived = false } = {}) {
  const table = await prisma.dataTable.findFirst({ where: { id, ...visibleTableWhere(auth), ...(!archived && { archivedAt: null }) } });
  if (!table) throw notFound("Table");
  return table;
}

/** Tells everyone viewing the table; the sidebar too when its name or place changed. */
function changed(auth: AccessClaims, tableId: string, change: TableChange) {
  emitToTable(tableId, change, auth.sub);
}
const treeChanged = () => broadcast("tables:changed");

const touch = (auth: AccessClaims, tableId: string) => prisma.dataTable.update({ where: { id: tableId }, data: { updatedById: auth.sub } });

const asCol = (c: DataColumn) => toColumnDTO(c);

/** A Files column needs the files feature (switched on for the company, and storage set up on the server). */
async function assertTypeAllowed(auth: AccessClaims, types: (ColumnType | undefined)[]) {
  if (types.includes("files") && !hasFeature(await activeCompany(auth.companyId), "files"))
    throw new HttpError(403, "File columns aren't available for your company", "feature_disabled");
}

async function people(): Promise<Map<string, Person>> {
  const users = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, email: true } });
  return new Map(users.map((u) => [u.id, u]));
}

async function nextPosition(model: "table" | "column" | "row" | "view", where: { tableId?: string; spaceId?: string; folderId?: string | null }) {
  const agg =
    model === "table"
      ? await prisma.dataTable.aggregate({ where: { spaceId: where.spaceId, folderId: where.folderId, archivedAt: null }, _max: { position: true } })
      : model === "column"
        ? await prisma.dataColumn.aggregate({ where: { tableId: where.tableId }, _max: { position: true } })
        : model === "row"
          ? await prisma.dataRow.aggregate({ where: { tableId: where.tableId }, _max: { position: true } })
          : await prisma.dataView.aggregate({ where: { tableId: where.tableId }, _max: { position: true } });
  return (agg._max.position ?? 0) + POSITION_STEP;
}

// ---------- Tables

export async function getTable(auth: AccessClaims, id: string) {
  await findVisibleTable(auth, id);
  const table = await prisma.dataTable.findUniqueOrThrow({
    where: { id },
    include: { columns: { orderBy: { position: "asc" } }, rows: { orderBy: { position: "asc" } }, views: { orderBy: { position: "asc" } } },
  });
  return toTableDTO(table);
}

export async function createTable(auth: AccessClaims, input: CreateTableInput) {
  const place = await resolveListPlace(auth, { spaceId: input.spaceId, folderId: input.folderId });
  if (input.id && (await prisma.dataTable.count({ where: { id: input.id } }))) throw new HttpError(409, "That table already exists", "table_exists");
  const columns: { id?: string; name: string; type: ColumnType; options?: object }[] = input.columns ?? DEFAULT_COLUMNS;
  await assertTypeAllowed(auth, columns.map((c) => c.type));
  const table = await prisma.dataTable.create({
    data: {
      id: input.id,
      ...place,
      name: input.name ?? "",
      emoji: input.emoji ?? null,
      color: input.color ?? null,
      position: await nextPosition("table", place),
      createdById: auth.sub,
      updatedById: auth.sub,
      columns: {
        create: columns.map((c, i) => ({
          id: c.id,
          companyId: currentCompanyId(),
          name: c.name,
          type: c.type,
          options: (c.options ?? {}) as Prisma.InputJsonValue,
          position: (i + 1) * POSITION_STEP,
        })),
      },
      views: { create: { companyId: currentCompanyId(), name: "All", position: POSITION_STEP, config: emptyViewConfig() } },
      // A fresh table starts with a few empty rows to type into (an import brings its own).
      ...(!input.columns && {
        rows: {
          create: Array.from({ length: STARTER_ROWS }, (_, i) => ({
            companyId: currentCompanyId(),
            position: (i + 1) * POSITION_STEP,
            createdById: auth.sub,
            updatedById: auth.sub,
          })),
        },
      }),
    },
  });
  treeChanged();
  return getTable(auth, table.id);
}

export async function updateTable(auth: AccessClaims, id: string, input: UpdateTableInput) {
  const table = await findVisibleTable(auth, id);
  const moving = input.spaceId !== undefined || input.folderId !== undefined;
  const place = moving
    ? await resolveListPlace(auth, { spaceId: input.spaceId ?? table.spaceId, folderId: input.folderId === undefined ? (input.spaceId ? null : table.folderId) : input.folderId })
    : null;
  const updated = await prisma.dataTable.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.emoji !== undefined && { emoji: input.emoji }),
      ...(input.color !== undefined && { color: input.color }),
      ...(place && { ...place, ...(input.position === undefined && { position: await nextPosition("table", place) }) }),
      ...(input.position !== undefined && { position: input.position }),
      updatedById: auth.sub,
    },
    select: tableSummarySelect,
  });
  const dto = toTableSummaryDTO(updated);
  changed(auth, id, { type: "table", table: dto });
  treeChanged();
  return dto;
}

export async function archiveTable(auth: AccessClaims, id: string) {
  const table = await findVisibleTable(auth, id);
  if (auth.role === "MEMBER" && table.createdById !== auth.sub) {
    throw new HttpError(403, "Only the person who created this table, or an admin or manager, can delete it", "forbidden");
  }
  await prisma.dataTable.update({ where: { id }, data: { archivedAt: new Date() } });
  treeChanged();
}

export async function restoreTable(auth: AccessClaims, id: string) {
  await findVisibleTable(auth, id, { archived: true });
  await prisma.dataTable.update({ where: { id }, data: { archivedAt: null } });
  treeChanged();
  return getTable(auth, id);
}

/** Gone for good: admins only, and only from the trash. */
export async function deleteTable(auth: AccessClaims, id: string) {
  if (auth.role !== "ADMIN") throw new HttpError(403, "Only admins can delete tables permanently", "forbidden");
  const table = await findVisibleTable(auth, id, { archived: true });
  if (!table.archivedAt) throw new HttpError(409, "Move it to the trash first", "not_archived");
  await removeTableFiles(id);
  await prisma.dataTable.delete({ where: { id } });
}

export async function listArchived(auth: AccessClaims, spaceId?: string) {
  const tables = await prisma.dataTable.findMany({
    where: { ...visibleTableWhere(auth), archivedAt: { not: null }, ...(spaceId && { spaceId }) },
    select: tableSummarySelect,
    orderBy: { updatedAt: "desc" },
  });
  return tables.map(toTableSummaryDTO);
}

// ---------- Columns

async function findColumn(auth: AccessClaims, id: string) {
  const column = await prisma.dataColumn.findUnique({ where: { id } });
  if (!column) throw notFound("Column");
  await findVisibleTable(auth, column.tableId);
  return column;
}

export async function createColumn(auth: AccessClaims, tableId: string, input: CreateColumnInput) {
  await findVisibleTable(auth, tableId);
  await assertTypeAllowed(auth, [input.type]);
  if ((await prisma.dataColumn.count({ where: { tableId } })) >= TABLE_MAX_COLUMNS)
    throw new HttpError(400, `Tables can have up to ${TABLE_MAX_COLUMNS} columns`, "too_many_columns");
  const column = await prisma.dataColumn.create({
    data: {
      id: input.id,
      tableId,
      name: input.name,
      type: input.type,
      options: (input.options ?? {}) as Prisma.InputJsonValue,
      width: input.width,
      position: input.position ?? (await nextPosition("column", { tableId })),
    },
  });
  await touch(auth, tableId);
  await history.record(prisma, tableId, auth.sub, "column:create", { columnId: column.id, meta: { columnName: column.name, columnType: input.type } });
  const dto = toColumnDTO(column);
  changed(auth, tableId, { type: "column", column: dto });
  return dto;
}

/** A deleted column back from history, with the values it had (in rows that still exist). */
export async function restoreColumn(
  auth: AccessClaims,
  tableId: string,
  snap: { id: string; name: string; type: ColumnType; options: object; width: number; position: number },
  values: Record<string, CellValue>,
) {
  await findVisibleTable(auth, tableId);
  if ((await prisma.dataColumn.count({ where: { tableId } })) >= TABLE_MAX_COLUMNS)
    throw new HttpError(400, `Tables can have up to ${TABLE_MAX_COLUMNS} columns`, "too_many_columns");
  const column = await prisma.dataColumn.create({
    data: { id: snap.id, tableId, name: snap.name, type: snap.type, options: snap.options as Prisma.InputJsonValue, width: snap.width, position: snap.position },
  });
  const rows = await prisma.dataRow.findMany({ where: { tableId, id: { in: Object.keys(values) } } });
  const columns = (await prisma.dataColumn.findMany({ where: { tableId } })).map(asCol);
  const directory = await people();
  const rewritten = await writeRows(
    rows.map((r) => {
      const merged = compact({ ...((r.values ?? {}) as CellValues), [column.id]: values[r.id] });
      return { id: r.id, values: merged, text: rowText(columns, merged, directory) };
    }),
    auth.sub,
  );
  await touch(auth, tableId);
  await history.record(prisma, tableId, auth.sub, "column:create", { columnId: column.id, meta: { columnName: column.name, columnType: snap.type, restored: true } });
  const dto = toColumnDTO(column);
  const rowDtos = rewritten.map(toRowDTO);
  changed(auth, tableId, { type: "column", column: dto, rows: rowDtos });
  await tidyMerges(auth, tableId);
  return { column: dto, rows: rowDtos };
}

/** Rename, resize, move, edit options, or change type (values are converted as well as they can be). */
export async function updateColumn(auth: AccessClaims, id: string, input: UpdateColumnInput) {
  const before = await findColumn(auth, id);
  if (input.type !== before.type) await assertTypeAllowed(auth, [input.type]);
  const from = asCol(before);
  const to: Col = { id, type: input.type ?? from.type, options: structuredClone(input.options ?? from.options) };
  const typeChanged = to.type !== from.type;
  // Options that were removed leave no dangling values behind.
  const removedChoices = new Set((from.options.choices ?? []).map((c) => c.id).filter((cid) => input.options && !to.options.choices?.some((c) => c.id === cid)));

  let rewritten: DataRow[] = [];
  if (typeChanged || removedChoices.size) {
    const rows = await prisma.dataRow.findMany({ where: { tableId: before.tableId } });
    const directory = await people();
    const updates: { id: string; values: CellValues }[] = [];
    for (const row of rows) {
      const values = (row.values ?? {}) as CellValues;
      let value = values[id];
      if (value === undefined) continue;
      if (removedChoices.size && Array.isArray(value)) value = (value as string[]).filter((v) => !removedChoices.has(v));
      else if (removedChoices.size && typeof value === "string" && removedChoices.has(value)) value = null;
      if (typeChanged) value = convertValue(value, { ...from, options: to.options }, to, directory);
      updates.push({ id: row.id, values: compact({ ...values, [id]: value }) });
    }
    const columns = (await prisma.dataColumn.findMany({ where: { tableId: before.tableId } })).map((c) => (c.id === id ? to : asCol(c)));
    rewritten = await writeRows(
      updates.map((u) => ({ ...u, text: rowText(columns, u.values, directory) })),
      auth.sub,
    );
  }

  const column = await prisma.dataColumn.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.width !== undefined && { width: input.width }),
      ...(input.position !== undefined && { position: input.position }),
      type: to.type,
      options: to.options as Prisma.InputJsonValue,
    },
  });
  await touch(auth, before.tableId);
  const words = [
    ...(input.name !== undefined && input.name !== before.name ? [`renamed from “${before.name}”`] : []),
    ...(typeChanged ? [`${COLUMN_TYPES[from.type].label} → ${COLUMN_TYPES[to.type].label}`] : []),
    ...(input.options && !!input.options.wrap !== !!from.options.wrap ? [input.options.wrap ? "wrap text on" : "wrap text off"] : []),
    ...(input.options && JSON.stringify({ ...input.options, wrap: undefined }) !== JSON.stringify({ ...from.options, wrap: undefined })
      ? [from.type === "number" ? "number format changed" : "options changed"]
      : []),
  ];
  if (words.length) {
    await history.record(prisma, before.tableId, auth.sub, "column:update", {
      columnId: id,
      meta: { columnName: column.name, columnType: to.type, changes: words, count: rewritten.length },
    });
  }
  const dto = toColumnDTO(column);
  const rows = rewritten.map(toRowDTO);
  changed(auth, before.tableId, { type: "column", column: dto, ...(rows.length && { rows }) });
  if (typeChanged || input.position !== undefined) await tidyMerges(auth, before.tableId);
  return { column: dto, rows };
}

export async function deleteColumn(auth: AccessClaims, id: string) {
  const column = await findColumn(auth, id);
  if ((await prisma.dataColumn.count({ where: { tableId: column.tableId } })) <= 1) throw new HttpError(400, "A table needs at least one column", "last_column");
  const companyId = currentCompanyId();
  // Kept in history with every value it held, so it can be brought back.
  const held = Object.fromEntries(
    (await prisma.dataRow.findMany({ where: { tableId: column.tableId }, select: { id: true, values: true } }))
      .map((r) => [r.id, ((r.values ?? {}) as CellValues)[id]] as const)
      .filter(([, v]) => v !== undefined),
  );
  await history.record(prisma, column.tableId, auth.sub, "column:delete", {
    columnId: id,
    before: { column: { id, name: column.name, type: column.type, options: column.options, width: column.width, position: column.position }, values: held },
    meta: { columnName: column.name, columnType: column.type as ColumnType, count: Object.keys(held).length },
  });
  await prisma.$transaction([
    prisma.dataColumn.delete({ where: { id } }),
    // Raw SQL isn't company-scoped automatically: the condition is spelled out.
    prisma.$executeRaw`UPDATE "DataRow" SET "values" = "values" - ${id} WHERE "tableId" = ${column.tableId} AND "companyId" = ${companyId} AND "values" ? ${id}`,
  ]);
  await touch(auth, column.tableId);
  changed(auth, column.tableId, { type: "column:deleted", id });
  await tidyMerges(auth, column.tableId);
}

// ---------- Rows

/** Checks every value (of every row) against its column; unknown columns and wrong types are refused. */
async function checkValues(tableId: string, rows: CellValues[]) {
  const columns = new Map((await prisma.dataColumn.findMany({ where: { tableId } })).map((c) => [c.id, asCol(c)]));
  const directory = await people();
  const ids = new Set(directory.keys());
  const files: FileRef[] = [];
  for (const [columnId, value] of rows.flatMap((values) => Object.entries(values))) {
    const col = columns.get(columnId);
    if (!col) throw new HttpError(400, "That column doesn't exist (any more)", "unknown_column");
    const problem = invalidValue(col, value, ids);
    if (problem) throw new HttpError(400, problem, "invalid_value");
    if (col.type === "files" && Array.isArray(value)) files.push(...(value as FileRef[]));
  }
  await checkFileRefs(tableId, files);
  return { columns: [...columns.values()], directory };
}

/** Saves whole rows at once (one statement), e.g. after a column changed type. */
async function writeRows(rows: { id: string; values: CellValues; text: string }[], by: string, db: Pick<typeof prisma, "$executeRaw" | "dataRow"> = prisma): Promise<DataRow[]> {
  if (!rows.length) return [];
  const companyId = currentCompanyId();
  const ids = rows.map((r) => r.id);
  await db.$executeRaw`
    UPDATE "DataRow" r SET "values" = v.vals::jsonb, "text" = v.txt, "updatedById" = ${by}, "updatedAt" = NOW()
    FROM unnest(${ids}::text[], ${rows.map((r) => JSON.stringify(r.values))}::text[], ${rows.map((r) => r.text)}::text[]) AS v(id, vals, txt)
    WHERE r.id = v.id AND r."companyId" = ${companyId}`;
  return db.dataRow.findMany({ where: { id: { in: ids } }, orderBy: { position: "asc" } });
}

export async function createRows(auth: AccessClaims, tableId: string, input: CreateRowsInput, opts: { restored?: boolean } = {}) {
  await findVisibleTable(auth, tableId);
  const count = await prisma.dataRow.count({ where: { tableId } });
  if (count + input.rows.length > TABLE_MAX_ROWS) throw new HttpError(400, `Tables can have up to ${TABLE_MAX_ROWS.toLocaleString("en")} rows`, "too_many_rows");
  const { columns, directory } = await checkValues(
    tableId,
    input.rows.map((r) => r.values ?? {}),
  );
  let position = await nextPosition("row", { tableId });
  const ids = input.rows.map((r) => r.id).filter((x): x is string => !!x);
  if (ids.length && (await prisma.dataRow.count({ where: { id: { in: ids } } }))) throw new HttpError(409, "Those rows already exist", "row_exists");

  const data = input.rows.map((r) => {
    const values = compact(r.values ?? {});
    const row = {
      id: r.id,
      tableId,
      position: r.position ?? position,
      values: values as Prisma.InputJsonValue,
      text: rowText(columns, values, directory),
      createdById: auth.sub,
      updatedById: auth.sub,
    };
    if (r.position === undefined) position += POSITION_STEP;
    return row;
  });
  const created = await prisma.dataRow.createManyAndReturn({ data });
  await touch(auth, tableId);
  await history.record(prisma, tableId, auth.sub, "rows:create", {
    ...(created.length === 1 && { rowId: created[0].id }),
    meta: {
      count: created.length,
      rowLabels: history.rowLabels(
        columns,
        created.map((r) => ({ values: r.values as CellValues })),
        directory,
      ),
      ...(opts.restored && { restored: true }),
    },
  });
  const rows = created.sort((a, b) => a.position - b.position).map(toRowDTO);
  changed(auth, tableId, { type: "rows", rows });
  // Rows put back between merged rows split that block.
  if (input.rows.some((r) => r.position !== undefined)) await tidyMerges(auth, tableId);
  return rows;
}

/** Only the cells sent change (locked while merging), so two people editing one row don't undo each other. */
export async function updateRow(auth: AccessClaims, id: string, input: UpdateRowInput, opts: { restored?: boolean } = {}) {
  const existing = await prisma.dataRow.findUnique({ where: { id }, select: { tableId: true } });
  if (!existing) throw notFound("Row");
  await findVisibleTable(auth, existing.tableId);
  const { columns, directory } = await checkValues(existing.tableId, [input.values ?? {}]);
  const companyId = currentCompanyId();

  const row = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ values: CellValues }[]>`SELECT "values" FROM "DataRow" WHERE id = ${id} AND "companyId" = ${companyId} FOR UPDATE`;
    if (!locked) throw notFound("Row");
    const values = compact({ ...locked.values, ...(input.values ?? {}) });
    const touched = Object.keys(input.values ?? {});
    await history.recordCells(tx, {
      userId: auth.sub,
      tableId: existing.tableId,
      rowId: id,
      columns,
      people: directory,
      before: Object.fromEntries(touched.map((k) => [k, locked.values[k] ?? null])),
      after: Object.fromEntries(touched.map((k) => [k, values[k] ?? null])),
      restored: opts.restored,
    });
    return tx.dataRow.update({
      where: { id },
      data: {
        values: values as Prisma.InputJsonValue,
        text: rowText(columns, values, directory),
        updatedById: auth.sub,
        ...(input.position !== undefined && { position: input.position }),
      },
    });
  });
  const dto = toRowDTO(row);
  changed(auth, existing.tableId, { type: "rows", rows: [dto] });
  if (input.position !== undefined) await tidyMerges(auth, existing.tableId);
  return dto;
}

export async function deleteRows(auth: AccessClaims, tableId: string, ids: string[]) {
  await findVisibleTable(auth, tableId);
  const doomed = await prisma.dataRow.findMany({ where: { tableId, id: { in: ids } }, orderBy: { position: "asc" } });
  const { count } = await prisma.dataRow.deleteMany({ where: { tableId, id: { in: ids } } });
  if (count) {
    await touch(auth, tableId);
    // The whole rows go into history, so they can be brought back.
    const columns = (await prisma.dataColumn.findMany({ where: { tableId } })).map(asCol);
    await history.record(prisma, tableId, auth.sub, "rows:delete", {
      ...(doomed.length === 1 && { rowId: doomed[0].id }),
      before: { rows: doomed.map((r) => ({ id: r.id, position: r.position, values: r.values })) },
      meta: {
        count: doomed.length,
        rowLabels: history.rowLabels(
          columns,
          doomed.map((r) => ({ values: r.values as CellValues })),
          await people(),
        ),
      },
    });
    changed(auth, tableId, { type: "rows:deleted", ids });
    await tidyMerges(auth, tableId);
  }
  return count;
}

// ---------- Importing an Excel file

/** Reads an .xlsx for the import dialog (which then creates the table, its rows and its merged cells). */
export async function readImportFile(data: Buffer) {
  if (!data.length) throw new HttpError(400, "The file is empty", "empty");
  try {
    return await readSpreadsheet(data);
  } catch {
    throw new HttpError(400, "That doesn't look like an Excel (.xlsx) file. Older .xls files need saving as .xlsx first.", "unreadable_file");
  }
}

// ---------- Merged cells

const mergesOf = (t: { merges: Prisma.JsonValue } | null) => ((t?.merges ?? []) as unknown as MergeDTO[]) ?? [];

/** Rows and columns in the table's own order (what merges are measured against). */
async function tableOrder(tableId: string, db: Pick<typeof prisma, "dataRow" | "dataColumn"> = prisma) {
  const [rows, columns] = await Promise.all([
    db.dataRow.findMany({ where: { tableId }, select: { id: true }, orderBy: [{ position: "asc" }, { id: "asc" }] }),
    db.dataColumn.findMany({ where: { tableId }, orderBy: { position: "asc" } }),
  ]);
  return { rowIds: rows.map((r) => r.id), columns: columns.map(asCol) };
}

/** One change to a table's merges at a time (two people merging at once can't drop each other's). */
async function lockMerges(tx: Pick<typeof prisma, "$queryRaw">, tableId: string) {
  const companyId = currentCompanyId();
  const [row] = await tx.$queryRaw<{ merges: MergeDTO[] }[]>`SELECT "merges" FROM "DataTable" WHERE id = ${tableId} AND "companyId" = ${companyId} FOR UPDATE`;
  if (!row) throw notFound("Table");
  return row.merges ?? [];
}

async function saveMerges(tx: Pick<typeof prisma, "dataTable">, tableId: string, merges: MergeDTO[]) {
  await tx.dataTable.update({ where: { id: tableId }, data: { merges: merges as unknown as Prisma.InputJsonValue } });
}

/** After rows or columns were deleted, moved or changed type: merges shrink or go (values stay). */
async function tidyMerges(auth: AccessClaims, tableId: string) {
  const current = mergesOf(await prisma.dataTable.findUnique({ where: { id: tableId }, select: { merges: true } }));
  if (!current.length) return;
  const next = await prisma.$transaction(async (tx) => {
    const merges = await lockMerges(tx, tableId);
    const { rowIds, columns } = await tableOrder(tableId, tx);
    const pruned = pruneMerges(merges, rowIds, columns);
    if (JSON.stringify(pruned) === JSON.stringify(merges)) return null;
    await saveMerges(tx, tableId, pruned);
    return pruned;
  });
  if (next) changed(auth, tableId, { type: "merges", merges: next });
}

/**
 * Merge a block of cells. Its value is the top-left cell's, copied into every row of its first
 * column (so each record keeps it); the block's other cells are cleared, as in Excel. History keeps
 * what was there, so undoing the merge brings it back.
 */
export async function mergeCells(auth: AccessClaims, tableId: string, input: CreateMergeInput) {
  await findVisibleTable(auth, tableId);
  const directory = await people();
  const result = await prisma.$transaction(async (tx) => {
    const merges = await lockMerges(tx, tableId);
    const { rowIds, columns } = await tableOrder(tableId, tx);
    const byId = new Map(columns.map((c) => [c.id, c]));
    if (input.columnIds.some((id) => !byId.has(id)) || input.rowIds.some((id) => !rowIds.includes(id))) {
      throw new HttpError(400, "Some of those rows or columns are gone. Try again.", "unknown_cells");
    }
    if (input.columnIds.some((id) => NOT_MERGEABLE.includes(byId.get(id)!.type))) {
      throw new HttpError(400, "File columns and automatic columns (Created by, Last edited) can't be merged", "not_mergeable");
    }
    const [block] = pruneMerges([{ id: randomUUID().replace(/-/g, ""), rowIds: input.rowIds, columnIds: input.columnIds }], rowIds, columns);
    if (!block) throw new HttpError(400, "Pick cells next to each other, with the table in its own order (no sort, filter or group)", "not_adjacent");
    if (merges.some((m) => mergesOverlap(m, block))) throw new HttpError(409, "Those cells overlap a merged block. Unmerge it first.", "overlaps_merge");

    const [first, ...rest] = block.columnIds;
    const rows = await tx.dataRow.findMany({ where: { tableId, id: { in: block.rowIds } } });
    const valuesOf = new Map(rows.map((r) => [r.id, (r.values ?? {}) as CellValues]));
    const top = valuesOf.get(block.rowIds[0])![first] ?? null;
    const before: Record<string, CellValues> = {};
    let cleared = 0;
    const updates = block.rowIds.flatMap((rowId) => {
      const values = valuesOf.get(rowId)!;
      const was: CellValues = {};
      if (JSON.stringify(values[first] ?? null) !== JSON.stringify(top)) was[first] = values[first] ?? null;
      for (const c of rest) if (values[c] !== undefined && values[c] !== null) was[c] = values[c];
      if (!Object.keys(was).length) return [];
      before[rowId] = was;
      cleared += Object.entries(was).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length)).length;
      const next = compact({ ...values, [first]: top, ...Object.fromEntries(rest.map((c) => [c, null])) });
      return [{ id: rowId, values: next, text: rowText(columns, next, directory) }];
    });
    const rewritten = await writeRows(updates, auth.sub, tx);
    const all = [...merges, block];
    await saveMerges(tx, tableId, all);
    await history.record(tx, tableId, auth.sub, "merge", {
      columnId: first,
      before: { mergeId: block.id, cells: before },
      meta: { columnName: byId.get(first)!.name, rows: block.rowIds.length, columns: block.columnIds.length, cleared },
    });
    return { merges: all, rows: rewritten.map(toRowDTO) };
  });
  await touch(auth, tableId);
  if (result.rows.length) changed(auth, tableId, { type: "rows", rows: result.rows });
  changed(auth, tableId, { type: "merges", merges: result.merges });
  return result;
}

/** Unmerge: the cells become separate again, each row keeping the value it shows. */
export async function unmergeCells(auth: AccessClaims, tableId: string, mergeId: string) {
  await findVisibleTable(auth, tableId);
  const merges = await prisma.$transaction(async (tx) => {
    const current = await lockMerges(tx, tableId);
    const merge = current.find((m) => m.id === mergeId);
    if (!merge) throw notFound("Merged block");
    const next = current.filter((m) => m.id !== mergeId);
    await saveMerges(tx, tableId, next);
    const column = await tx.dataColumn.findUnique({ where: { id: merge.columnIds[0] }, select: { name: true } });
    await history.record(tx, tableId, auth.sub, "unmerge", {
      columnId: merge.columnIds[0],
      meta: { columnName: column?.name, rows: merge.rowIds.length, columns: merge.columnIds.length },
    });
    return next;
  });
  await touch(auth, tableId);
  changed(auth, tableId, { type: "merges", merges });
  return merges;
}

/** Editing a merged cell: the value goes into every row of the block's first column. */
export async function setMergeValue(auth: AccessClaims, tableId: string, mergeId: string, value: CellValue) {
  await findVisibleTable(auth, tableId);
  const merge = mergesOf(await prisma.dataTable.findUnique({ where: { id: tableId }, select: { merges: true } })).find((m) => m.id === mergeId);
  if (!merge) throw notFound("Merged block");
  const columnId = merge.columnIds[0];
  const { columns, directory } = await checkValues(tableId, [{ [columnId]: value }]);
  const companyId = currentCompanyId();
  const rows = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string; values: CellValues }[]>`
      SELECT id, "values" FROM "DataRow" WHERE id = ANY(${merge.rowIds}::text[]) AND "tableId" = ${tableId} AND "companyId" = ${companyId} FOR UPDATE`;
    const updates = [];
    for (const row of locked) {
      const was = row.values[columnId] ?? null;
      if (JSON.stringify(was) === JSON.stringify(value ?? null)) continue;
      const next = compact({ ...row.values, [columnId]: value });
      await history.recordCells(tx, { userId: auth.sub, tableId, rowId: row.id, columns, people: directory, before: { [columnId]: was }, after: { [columnId]: value ?? null } });
      updates.push({ id: row.id, values: next, text: rowText(columns, next, directory) });
    }
    return (await writeRows(updates, auth.sub, tx)).map(toRowDTO);
  });
  if (rows.length) {
    await touch(auth, tableId);
    changed(auth, tableId, { type: "rows", rows });
  }
  return rows;
}

/** Undoing a merge (from history): the block goes and the cells get back what they had. */
export async function undoMerge(auth: AccessClaims, tableId: string, mergeId: string, cells: Record<string, CellValues>) {
  await findVisibleTable(auth, tableId);
  const directory = await people();
  const result = await prisma.$transaction(async (tx) => {
    const current = await lockMerges(tx, tableId);
    const merge = current.find((m) => m.id === mergeId);
    if (!merge) throw new HttpError(409, "That block isn't merged any more", "cant_restore");
    const next = current.filter((m) => m.id !== mergeId);
    await saveMerges(tx, tableId, next);
    const { columns } = await tableOrder(tableId, tx);
    const rows = await tx.dataRow.findMany({ where: { tableId, id: { in: Object.keys(cells) } } });
    const updates = rows.map((r) => {
      const values = compact({ ...((r.values ?? {}) as CellValues), ...cells[r.id] });
      return { id: r.id, values, text: rowText(columns, values, directory) };
    });
    const rewritten = await writeRows(updates, auth.sub, tx);
    const column = columns.find((c) => c.id === merge.columnIds[0]);
    await history.record(tx, tableId, auth.sub, "unmerge", {
      columnId: merge.columnIds[0],
      meta: { columnName: column?.name, rows: merge.rowIds.length, columns: merge.columnIds.length, restored: true },
    });
    return { merges: next, rows: rewritten.map(toRowDTO) };
  });
  await touch(auth, tableId);
  if (result.rows.length) changed(auth, tableId, { type: "rows", rows: result.rows });
  changed(auth, tableId, { type: "merges", merges: result.merges });
  return result;
}

// ---------- Views

async function findView(auth: AccessClaims, id: string) {
  const view = await prisma.dataView.findUnique({ where: { id } });
  if (!view) throw notFound("View");
  await findVisibleTable(auth, view.tableId);
  return view;
}

export async function createView(auth: AccessClaims, tableId: string, input: CreateViewInput) {
  await findVisibleTable(auth, tableId);
  const view = await prisma.dataView.create({
    data: { id: input.id, tableId, name: input.name, config: (input.config ?? emptyViewConfig()) as Prisma.InputJsonValue, position: await nextPosition("view", { tableId }) },
  });
  const dto = toViewDTO(view);
  changed(auth, tableId, { type: "view", view: dto });
  return dto;
}

export async function updateView(auth: AccessClaims, id: string, input: UpdateViewInput) {
  const before = await findView(auth, id);
  const view = await prisma.dataView.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.position !== undefined && { position: input.position }),
      ...(input.config !== undefined && { config: input.config as Prisma.InputJsonValue }),
    },
  });
  const dto = toViewDTO(view);
  changed(auth, before.tableId, { type: "view", view: dto });
  return dto;
}

export async function deleteView(auth: AccessClaims, id: string) {
  const view = await findView(auth, id);
  if ((await prisma.dataView.count({ where: { tableId: view.tableId } })) <= 1) throw new HttpError(400, "A table needs at least one view", "last_view");
  await prisma.dataView.delete({ where: { id } });
  changed(auth, view.tableId, { type: "view:deleted", id });
}

// ---------- Search (⌘K)

function snippet(text: string, q: string) {
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return text.slice(0, 80);
  const start = Math.max(0, at - 30);
  return `${start ? "…" : ""}${text.slice(start, at + q.length + 50)}${at + q.length + 50 < text.length ? "…" : ""}`;
}

export async function search(auth: AccessClaims, q: string, limit: number): Promise<TableSearchHitDTO[]> {
  const visible = { ...visibleTableWhere(auth), archivedAt: null };
  const [tables, rows] = await Promise.all([
    prisma.dataTable.findMany({ where: { ...visible, name: { contains: q, mode: "insensitive" } }, select: tableSummarySelect, take: limit, orderBy: { updatedAt: "desc" } }),
    prisma.dataRow.findMany({
      where: { text: { contains: q, mode: "insensitive" }, table: visible },
      select: { id: true, text: true, table: { select: tableSummarySelect } },
      take: limit,
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  return [
    ...tables.map((t) => ({ table: toTableSummaryDTO(t), row: null })),
    ...rows.map((r) => ({ table: toTableSummaryDTO(r.table), row: { id: r.id, snippet: snippet(r.text, q) } })),
  ].slice(0, limit);
}
