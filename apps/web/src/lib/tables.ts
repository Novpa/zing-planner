"use client";

import { useEffect, useMemo } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  POSITION_STEP,
  TABLE_BATCH_MAX,
  type CellValue,
  type CellValues,
  type FileRef,
  type ColumnDTO,
  type CreateColumnInput,
  type CreateTableInput,
  type HistoryEntryDTO,
  type MeDTO,
  type MergeDTO,
  type RowDTO,
  type SpaceDTO,
  type TableChange,
  type TableDTO,
  type TableSearchHitDTO,
  type TableSummaryDTO,
  type UpdateColumnInput,
  type UpdateTableInput,
  type UpdateViewInput,
  type ViewConfig,
  type ViewDTO,
} from "@orbit/shared";
import { api } from "./api";
import { useFeature } from "./company";
import { getSocket } from "./socket";
import { spaceKeys } from "./spaces";
import { showUndo } from "./undo";
import { newTableId } from "./table-csv";

export const tableKeys = {
  table: (id: string) => ["table", id] as const,
  search: (q: string) => ["tables", "search", q] as const,
  archived: ["tables", "archived"] as const,
  history: (id: string, filter: { rowId?: string; userId?: string }) => ["table-history", id, filter] as const,
};

/** Tables being created right now: their page waits for them instead of saying "not found". */
const creating = new Map<string, Promise<unknown>>();

export const newRowId = () => "r" + crypto.randomUUID().replace(/-/g, "");
export const newColumnId = () => "c" + crypto.randomUUID().replace(/-/g, "");
export const newViewId = () => "v" + crypto.randomUUID().replace(/-/g, "");

export function useTable(id: string) {
  return useQuery({
    queryKey: tableKeys.table(id),
    queryFn: async () => {
      await creating.get(id)?.catch(() => {});
      // `?? []`: the website can deploy before the API that adds merges; don't crash in between.
      return api<{ table: TableDTO }>(`/tables/${id}`).then((r) => ({ ...r.table, merges: r.table.merges ?? [] }));
    },
  });
}

export function useTableSearch(q: string) {
  return useQuery({
    queryKey: tableKeys.search(q),
    queryFn: () => api<{ hits: TableSearchHitDTO[] }>(`/tables/search?q=${encodeURIComponent(q)}&limit=8`).then((r) => r.hits),
    enabled: useFeature("tables") && q.length >= 2,
  });
}

export function useArchivedTables(spaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...tableKeys.archived, spaceId],
    queryFn: () => api<{ tables: TableSummaryDTO[] }>(`/tables/archived?spaceId=${spaceId}`).then((r) => r.tables),
    enabled,
  });
}

export const canArchiveTable = (me: Pick<MeDTO, "id" | "role"> | undefined, table: Pick<TableSummaryDTO, "createdById">) =>
  !!me && (me.role !== "MEMBER" || table.createdById === me.id);

/** Opens at once: the sidebar shows it and its page waits for the server. Returns the new table's id. */
export function useCreateTable() {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: (input: CreateTableInput & { id: string }) => api<{ table: TableDTO }>("/tables", { method: "POST", json: input }).then((r) => r.table),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: spaceKeys.tree });
      const spaces = qc.getQueryData<SpaceDTO[]>(spaceKeys.tree) ?? [];
      const spaceId = input.spaceId ?? spaces.find((s) => s.folders.some((f) => f.id === input.folderId))?.id;
      if (!spaceId) return;
      const temp: TableSummaryDTO = {
        id: input.id,
        name: input.name ?? "",
        emoji: input.emoji ?? null,
        color: null,
        spaceId,
        folderId: input.folderId ?? null,
        position: Number.MAX_SAFE_INTEGER,
        createdById: qc.getQueryData<MeDTO>(["me"])?.id ?? null,
        updatedAt: new Date().toISOString(),
      };
      qc.setQueryData<SpaceDTO[]>(spaceKeys.tree, (list) => list?.map((s) => (s.id === spaceId ? { ...s, tables: [...s.tables, temp] } : s)));
    },
    onSuccess: (table) => qc.setQueryData(tableKeys.table(table.id), table),
    onSettled: (_t, _e, input) => {
      creating.delete(input.id);
      qc.invalidateQueries({ queryKey: spaceKeys.tree });
    },
  });
  return {
    ...mutation,
    create: (input: CreateTableInput) => {
      const id = input.id ?? newTableId();
      creating.set(id, mutation.mutateAsync({ ...input, id }));
      return id;
    },
  };
}

// ---------- Editing an open table

type Updater = (t: TableDTO) => TableDTO;
const byPosition = <T extends { position: number }>(list: T[]) => [...list].sort((a, b) => a.position - b.position);

function upsertRows(t: TableDTO, rows: RowDTO[]): TableDTO {
  const map = new Map(t.rows.map((r) => [r.id, r]));
  for (const r of rows) map.set(r.id, r);
  return { ...t, rows: byPosition([...map.values()]) };
}

/** A change from the server (someone else's edit, or a reply) applied to the cached table. */
export function applyChange(t: TableDTO, change: TableChange): TableDTO {
  switch (change.type) {
    case "rows":
      return upsertRows(t, change.rows);
    case "rows:deleted": {
      const gone = new Set(change.ids);
      return { ...t, rows: t.rows.filter((r) => !gone.has(r.id)) };
    }
    case "column": {
      const others = t.columns.filter((c) => c.id !== change.column.id);
      const next = { ...t, columns: byPosition([...others, change.column]) };
      return change.rows?.length ? upsertRows(next, change.rows) : next;
    }
    case "column:deleted":
      return {
        ...t,
        columns: t.columns.filter((c) => c.id !== change.id),
        rows: t.rows.map((r) => {
          if (!(change.id in r.values)) return r;
          const values = { ...r.values };
          delete values[change.id];
          return { ...r, values };
        }),
      };
    case "view":
      return { ...t, views: byPosition([...t.views.filter((v) => v.id !== change.view.id), change.view]) };
    case "view:deleted":
      return { ...t, views: t.views.filter((v) => v.id !== change.id) };
    case "table":
      return { ...t, ...change.table };
    case "merges":
      return { ...t, merges: change.merges };
  }
}

/**
 * Every edit to one table: applied to the screen at once, then saved. If saving fails the table is
 * reloaded from the server (so nothing wrong stays on screen) and `onError` says why.
 */
export function useTableActions(tableId: string, onError: (message: string) => void) {
  const qc = useQueryClient();
  return useMemo(() => {
    const key = tableKeys.table(tableId);
    const get = () => qc.getQueryData<TableDTO>(key);
    const set = (fn: Updater) => qc.setQueryData<TableDTO>(key, (t) => (t ? fn(t) : t));
    const me = () => qc.getQueryData<MeDTO>(["me"])?.id ?? null;
    const save = async <T>(request: () => Promise<T>, apply?: (result: T) => Updater): Promise<T | undefined> => {
      try {
        const result = await request();
        if (apply) set(apply(result));
        void qc.invalidateQueries({ queryKey: ["table-history", tableId] }); // only refetched if it's on screen
        return result;
      } catch (err) {
        onError(err instanceof Error ? err.message : "Couldn't save that change");
        await qc.invalidateQueries({ queryKey: key });
        return undefined;
      }
    };
    const tree = () => qc.invalidateQueries({ queryKey: spaceKeys.tree });

    const actions = {
      updateTable: (patch: UpdateTableInput) => {
        set((t) => ({ ...t, ...patch }) as TableDTO);
        return save(() => api<{ table: TableSummaryDTO }>(`/tables/${tableId}`, { method: "PATCH", json: patch }).then((r) => (tree(), r.table)));
      },

      setCell: (rowId: string, columnId: string, value: CellValue) => actions.setCells(rowId, { [columnId]: value }),
      /** Adds an uploaded file to a cell, on top of whatever it holds by then (uploads take a while). */
      addFile: (rowId: string, columnId: string, file: FileRef) => {
        const current = (get()?.rows.find((r) => r.id === rowId)?.values[columnId] ?? []) as FileRef[];
        return actions.setCell(rowId, columnId, [...current.filter((f) => f.id !== file.id), file]);
      },
      /** Takes a file out of a cell (it stays in storage, so history can bring it back). */
      removeFile: (rowId: string, columnId: string, fileId: string) => {
        const current = (get()?.rows.find((r) => r.id === rowId)?.values[columnId] ?? []) as FileRef[];
        return actions.setCell(rowId, columnId, current.filter((f) => f.id !== fileId));
      },
      setCells: (rowId: string, values: CellValues) => {
        set((t) => ({
          ...t,
          rows: t.rows.map((r) => (r.id === rowId ? { ...r, values: { ...r.values, ...values }, updatedById: me(), updatedAt: new Date().toISOString() } : r)),
        }));
        return save(
          () => api<{ row: RowDTO }>(`/tables/rows/${rowId}`, { method: "PATCH", json: { values } }).then((r) => r.row),
          (row) => (t) => upsertRows(t, [row]),
        );
      },
      /** Merge a block (Excel-style). The top-left value fills the first column; the rest is cleared. */
      mergeCells: (rowIds: string[], columnIds: string[]) => {
        const t = get();
        if (!t) return;
        const [first, ...rest] = columnIds;
        const top = t.rows.find((r) => r.id === rowIds[0])?.values[first] ?? null;
        const inBlock = new Set(rowIds);
        set((t) => ({
          ...t,
          merges: [...t.merges, { id: `temp-${Date.now()}`, rowIds, columnIds }],
          rows: t.rows.map((r) => {
            if (!inBlock.has(r.id)) return r;
            const values: CellValues = { ...r.values, [first]: top };
            for (const c of rest) delete values[c];
            return { ...r, values };
          }),
        }));
        return save(
          () => api<{ merges: MergeDTO[]; rows: RowDTO[] }>(`/tables/${tableId}/merges`, { method: "POST", json: { rowIds, columnIds } }),
          ({ merges, rows }) =>
            (t) =>
              upsertRows({ ...t, merges }, rows),
        );
      },
      unmergeCells: (mergeId: string) => {
        set((t) => ({ ...t, merges: t.merges.filter((m) => m.id !== mergeId) }));
        return save(
          () => api<{ merges: MergeDTO[] }>(`/tables/${tableId}/merges/${mergeId}`, { method: "DELETE" }),
          ({ merges }) =>
            (t) => ({ ...t, merges }),
        );
      },
      /** A merged cell's value goes into every row of the block's first column. */
      setMergeValue: (mergeId: string, value: CellValue) => {
        const merge = get()?.merges.find((m) => m.id === mergeId);
        if (!merge) return;
        const inBlock = new Set(merge.rowIds);
        const columnId = merge.columnIds[0];
        set((t) => ({ ...t, rows: t.rows.map((r) => (inBlock.has(r.id) ? { ...r, values: { ...r.values, [columnId]: value } } : r)) }));
        return save(
          () => api<{ rows: RowDTO[] }>(`/tables/${tableId}/merges/${mergeId}`, { method: "PATCH", json: { value } }).then((r) => r.rows),
          (rows) => (t) => upsertRows(t, rows),
        );
      },
      moveRow: (rowId: string, position: number) => {
        set((t) => ({ ...t, rows: byPosition(t.rows.map((r) => (r.id === rowId ? { ...r, position } : r))) }));
        return save(() => api(`/tables/rows/${rowId}`, { method: "PATCH", json: { position } }));
      },

      /** New rows (at the end, or at given positions), saved in batches; returns their ids. */
      addRows: (rows: { values?: CellValues; position?: number }[]) => {
        const t = get();
        let position = Math.max(0, ...(t?.rows.map((r) => r.position) ?? [0]));
        const now = new Date().toISOString();
        const created: RowDTO[] = rows.map((r) => ({
          id: newRowId(),
          position: r.position ?? (position += POSITION_STEP),
          values: r.values ?? {},
          createdById: me(),
          updatedById: me(),
          createdAt: now,
          updatedAt: now,
        }));
        set((t) => upsertRows(t, created));
        void (async () => {
          for (let i = 0; i < created.length; i += TABLE_BATCH_MAX) {
            const batch = created.slice(i, i + TABLE_BATCH_MAX).map(({ id, position, values }) => ({ id, position, values }));
            const ok = await save(
              () => api<{ rows: RowDTO[] }>(`/tables/${tableId}/rows`, { method: "POST", json: { rows: batch } }).then((r) => r.rows),
              (saved) => (t) => upsertRows(t, saved),
            );
            if (!ok) return;
          }
        })();
        return created.map((r) => r.id);
      },

      /** Deletes rows, with Undo (they come back with the same ids and values). */
      deleteRows: (ids: string[]) => {
        const gone = new Set(ids);
        const removed = get()?.rows.filter((r) => gone.has(r.id)) ?? [];
        if (!removed.length) return;
        set((t) => ({ ...t, rows: t.rows.filter((r) => !gone.has(r.id)) }));
        void save(async () => {
          for (let i = 0; i < ids.length; i += TABLE_BATCH_MAX) {
            await api(`/tables/${tableId}/rows/delete`, { method: "POST", json: { ids: ids.slice(i, i + TABLE_BATCH_MAX) } });
          }
        }).then(() =>
          showUndo(removed.length === 1 ? "Row deleted" : `${removed.length} rows deleted`, () => {
            set((t) => upsertRows(t, removed));
            void (async () => {
              for (let i = 0; i < removed.length; i += TABLE_BATCH_MAX) {
                const batch = removed.slice(i, i + TABLE_BATCH_MAX).map(({ id, position, values }) => ({ id, position, values }));
                await save(() => api<{ rows: RowDTO[] }>(`/tables/${tableId}/rows`, { method: "POST", json: { rows: batch } }));
              }
            })();
          }),
        );
      },

      addColumn: (input: Omit<CreateColumnInput, "id">) => {
        const t = get();
        const column: ColumnDTO = {
          id: newColumnId(),
          name: input.name,
          type: input.type,
          options: input.options ?? {},
          width: input.width ?? 180,
          position: input.position ?? Math.max(0, ...(t?.columns.map((c) => c.position) ?? [0])) + POSITION_STEP,
        };
        set((t) => ({ ...t, columns: byPosition([...t.columns, column]) }));
        void save(
          () =>
            api<{ column: ColumnDTO }>(`/tables/${tableId}/columns`, { method: "POST", json: { ...input, id: column.id, position: column.position, width: column.width } }).then(
              (r) => r.column,
            ),
          (saved) => (t) => applyChange(t, { type: "column", column: saved }),
        );
        return column.id;
      },
      updateColumn: (columnId: string, patch: UpdateColumnInput) => {
        // A type change rewrites values on the server: those come back with the reply.
        set((t) => ({ ...t, columns: byPosition(t.columns.map((c) => (c.id === columnId ? ({ ...c, ...patch, options: patch.options ?? c.options } as ColumnDTO) : c))) }));
        return save(
          () => api<{ column: ColumnDTO; rows: RowDTO[] }>(`/tables/columns/${columnId}`, { method: "PATCH", json: patch }),
          ({ column, rows }) =>
            (t) =>
              applyChange(t, { type: "column", column, rows }),
        );
      },
      deleteColumn: (columnId: string) => {
        set((t) => applyChange(t, { type: "column:deleted", id: columnId }));
        return save(() => api(`/tables/columns/${columnId}`, { method: "DELETE" }));
      },

      addView: (name: string, config?: ViewConfig) => {
        const t = get();
        const view: ViewDTO = {
          id: newViewId(),
          name,
          position: Math.max(0, ...(t?.views.map((v) => v.position) ?? [0])) + POSITION_STEP,
          config: config ?? { sorts: [], filters: [], groupBy: null, hidden: [] },
        };
        set((t) => ({ ...t, views: byPosition([...t.views, view]) }));
        void save(
          () => api<{ view: ViewDTO }>(`/tables/${tableId}/views`, { method: "POST", json: { id: view.id, name, config: view.config } }).then((r) => r.view),
          (saved) => (t) => applyChange(t, { type: "view", view: saved }),
        );
        return view.id;
      },
      updateView: (viewId: string, patch: UpdateViewInput) => {
        set((t) => ({ ...t, views: t.views.map((v) => (v.id === viewId ? ({ ...v, ...patch, config: patch.config ?? v.config } as ViewDTO) : v)) }));
        return save(() => api(`/tables/views/${viewId}`, { method: "PATCH", json: patch }));
      },
      deleteView: (viewId: string) => {
        set((t) => ({ ...t, views: t.views.filter((v) => v.id !== viewId) }));
        return save(() => api(`/tables/views/${viewId}`, { method: "DELETE" }));
      },

      archive: () => save(() => api(`/tables/${tableId}/archive`, { method: "POST" }).then(tree)),
    };
    return actions;
  }, [qc, tableId, onError]);
}

/** Keeps an open table in step with everyone else's edits (and catches up after being offline). */
export function useTableLive(tableId: string, meId: string | undefined, enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled || !meId) return;
    const socket = getSocket();
    const key = tableKeys.table(tableId);
    const join = () => socket.emit("table:join", { tableId }, () => {});
    const onChange = ({ tableId: id, change, by }: { tableId: string; change: TableChange; by: string }) => {
      // Our own edits are already on screen (and their replies applied); echoes could briefly undo a newer edit.
      if (id !== tableId || by === meId) return;
      qc.setQueryData<TableDTO>(key, (t) => (t ? applyChange(t, change) : t));
      void qc.invalidateQueries({ queryKey: ["table-history", tableId] });
    };
    const onConnect = () => {
      join();
      void qc.invalidateQueries({ queryKey: key });
    };
    socket.on("table:changed", onChange);
    socket.on("connect", onConnect);
    if (socket.connected) join();
    return () => {
      socket.off("table:changed", onChange);
      socket.off("connect", onConnect);
      socket.emit("table:leave", { tableId });
    };
  }, [qc, tableId, meId, enabled]);
}

/** Restores an archived table from the trash. */
export function useRestoreTable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ table: TableDTO }>(`/tables/${id}/restore`, { method: "POST" }).then((r) => r.table),
    meta: { successToast: "Table restored" },
    onSuccess: (table) => qc.setQueryData(tableKeys.table(table.id), table),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: spaceKeys.tree });
      qc.invalidateQueries({ queryKey: tableKeys.archived });
    },
  });
}

/** Gone for good (admins, from the trash). */
export function useDeleteTable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/tables/${id}`, { method: "DELETE" }),
    onSettled: () => qc.invalidateQueries({ queryKey: tableKeys.archived }),
  });
}

/** For places outside the page that need to drop a table's cache (e.g. after archiving). */
export const forgetTable = (qc: QueryClient, id: string) => qc.removeQueries({ queryKey: tableKeys.table(id) });

type HistoryPage = { entries: HistoryEntryDTO[]; hasMore: boolean };

/** Who changed what, newest first (one row, one person, or the whole table), loaded 50 at a time. */
export function useTableHistory(tableId: string, filter: { rowId?: string; userId?: string }) {
  return useInfiniteQuery({
    queryKey: tableKeys.history(tableId, filter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({
        limit: "50",
        ...(filter.rowId && { rowId: filter.rowId }),
        ...(filter.userId && { userId: filter.userId }),
        ...(pageParam && { before: pageParam }),
      });
      return api<HistoryPage>(`/tables/${tableId}/history?${q}`);
    },
    getNextPageParam: (last) => (last.hasMore ? last.entries.at(-1)?.at : undefined),
  });
}

/** Undo a cell change, or bring back deleted rows or a deleted column. */
export function useRestoreChange(tableId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (changeId: string) => api(`/tables/history/${changeId}/restore`, { method: "POST" }),
    meta: { successToast: "Change restored" },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: tableKeys.table(tableId) });
      qc.invalidateQueries({ queryKey: ["table-history", tableId] });
    },
  });
}
