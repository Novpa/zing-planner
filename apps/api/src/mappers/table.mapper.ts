import type { DataColumn, DataRow, DataTable, DataView } from "@prisma/client";
import {
  columnOptionsSchema,
  viewConfigSchema,
  type CellValues,
  type ColumnDTO,
  type ColumnType,
  type MergeDTO,
  type RowDTO,
  type TableDTO,
  type TableSummaryDTO,
  type ViewDTO,
} from "@orbit/shared";

export const tableSummarySelect = {
  id: true,
  name: true,
  emoji: true,
  color: true,
  spaceId: true,
  folderId: true,
  position: true,
  createdById: true,
  updatedAt: true,
} as const;

export function toTableSummaryDTO(t: Pick<DataTable, keyof typeof tableSummarySelect>): TableSummaryDTO {
  return {
    id: t.id,
    name: t.name,
    emoji: t.emoji,
    color: t.color,
    spaceId: t.spaceId,
    folderId: t.folderId,
    position: t.position,
    createdById: t.createdById,
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function toColumnDTO(c: DataColumn): ColumnDTO {
  const options = columnOptionsSchema.safeParse(c.options);
  return { id: c.id, name: c.name, type: c.type as ColumnType, position: c.position, width: c.width, options: options.success ? options.data : {} };
}

export function toRowDTO(r: DataRow): RowDTO {
  return {
    id: r.id,
    position: r.position,
    values: (r.values ?? {}) as CellValues,
    createdById: r.createdById,
    updatedById: r.updatedById,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toViewDTO(v: DataView): ViewDTO {
  return { id: v.id, name: v.name, position: v.position, config: viewConfigSchema.parse(v.config ?? {}) };
}

export function toTableDTO(t: DataTable & { columns: DataColumn[]; rows: DataRow[]; views: DataView[] }): TableDTO {
  return {
    ...toTableSummaryDTO(t),
    columns: t.columns.map(toColumnDTO),
    rows: t.rows.map(toRowDTO),
    views: t.views.map(toViewDTO),
    merges: (t.merges ?? []) as unknown as MergeDTO[],
    createdAt: t.createdAt.toISOString(),
    archivedAt: t.archivedAt?.toISOString() ?? null,
  };
}
