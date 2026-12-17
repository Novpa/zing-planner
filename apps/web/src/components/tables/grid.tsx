"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, Combine, Eraser, GripVertical, Maximize2, Plus, SquareSplitHorizontal, Trash2 } from "lucide-react";
import {
  AUTO_COLUMN_TYPES,
  blockIndex,
  COLUMN_TYPE_KEYS,
  NOT_MERGEABLE,
  resolveMerges,
  COLUMN_TYPES,
  positionBetween,
  type CellValue,
  type CellValues,
  type Choice,
  type ColumnDTO,
  type ColumnType,
  type FileRef,
  type MergeBlock,
  type MergeDTO,
  type RowDTO,
} from "@orbit/shared";
import { cellRawText, cellText, cellValue, isEmptyValue, type RowGroup } from "@/lib/table-query";
import { parseDelimited, toDelimited, valueFromText } from "@/lib/table-csv";
import type { useTableActions } from "@/lib/tables";
import { cn } from "@/lib/cn";
import { confirmDialog } from "@/lib/confirm";
import { Button } from "@/components/ui";
import { CellView, InlineEditor, Picker, PICKER_TYPES, TYPE_ICONS, type Directory } from "./cells";
import { ColumnMenu, WRAPPABLE } from "./column-menu";
import { FilesPanel } from "./files";
import { useFeature } from "@/lib/company";
import { Chip, Floating } from "./floating";
import { MenuItem } from "@/components/notes/popover";

type Actions = ReturnType<typeof useTableActions>;
type Item = { kind: "group"; group: RowGroup } | { kind: "row"; row: RowDTO } | { kind: "add" };
type Pos = { rowId: string; colId: string };

const ROW_H = 36;
const GUTTER = 48; // row number / drag handle / open
const ADD_COL = 44;

const isAuto = (c: ColumnDTO) => AUTO_COLUMN_TYPES.includes(c.type);
/** Types you type into (so a key press starts editing, like a spreadsheet). */
const TYPABLE: ColumnType[] = ["text", "number", "date", "url", "email", "phone"];

/**
 * The spreadsheet: only the rows on screen are drawn (thousands scroll smoothly). Click or Enter to
 * edit; arrows, Tab and Enter move; paste blocks of cells from Excel or Google Sheets.
 */
export function Grid({
  tableId,
  columns,
  rows,
  merges,
  groups,
  people,
  actions,
  canReorder,
  onOpenRow,
  onSort,
  onHide,
}: {
  tableId: string;
  columns: ColumnDTO[];
  rows: RowDTO[];
  merges: MergeDTO[];
  groups: RowGroup[] | null;
  people: Directory;
  actions: Actions;
  /** The table's own order (no sort, filter, group or search): rows can be dragged and merged cells show. */
  canReorder: boolean;
  onOpenRow: (rowId: string) => void;
  onSort: (columnId: string, dir: "asc" | "desc") => void;
  onHide: (columnId: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Pos | null>(null);
  /** A block of cells (Shift+click, drag, Shift+arrows); `anchor` is where it started. */
  const [range, setRange] = useState<{ anchor: Pos; focus: Pos } | null>(null);
  const [cellMenu, setCellMenu] = useState<HTMLElement | null>(null);
  const dragFrom = useRef<Pos | null>(null);
  /** `files`: dropped or pasted on a Files cell, uploaded as its panel opens. */
  const [editing, setEditing] = useState<(Pos & { seed?: string; files?: File[] }) | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ col: ColumnDTO; anchor: HTMLElement } | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const wasActive = useRef(false);

  const width = (c: ColumnDTO) => widths[c.id] ?? c.width;
  const total = GUTTER + columns.reduce((n, c) => n + width(c), 0) + ADD_COL;

  const items: Item[] = useMemo(() => {
    const list: Item[] = groups
      ? groups.flatMap((g) => [{ kind: "group", group: g } as Item, ...(collapsed.has(g.key) ? [] : g.rows.map((row) => ({ kind: "row", row }) as Item))])
      : rows.map((row) => ({ kind: "row", row }));
    return [...list, { kind: "add" }];
  }, [rows, groups, collapsed]);
  const visibleRows = useMemo(() => items.flatMap((i) => (i.kind === "row" ? [i.row] : [])), [items]);
  const rowIndex = useMemo(() => new Map(visibleRows.map((r, i) => [r.id, i])), [visibleRows]);
  const colIndex = useMemo(() => new Map(columns.map((c, i) => [c.id, i])), [columns]);

  // Merged cells show in the table's own order (then a row's place in `items` is its place among the
  // rows). A block mixing the first column (which stays put when scrolling sideways) with others shows unmerged.
  const blocks = useMemo(
    () =>
      canReorder && !groups
        ? resolveMerges(
            merges,
            visibleRows.map((r) => r.id),
            columns.map((c) => c.id),
          ).filter((b) => b.c0 > 0 || b.c1 === 0)
        : [],
    [canReorder, groups, merges, visibleRows, columns],
  );
  const covering = useMemo(() => blockIndex(blocks), [blocks]);
  const blockAt = (r: number, c: number) => covering.get(`${r}:${c}`);
  const blockOf = (p: Pos) => blockAt(rowIndex.get(p.rowId) ?? -1, colIndex.get(p.colId) ?? -1);
  /** A cell under a merged block stands for the block: its top-left cell. */
  const toAnchor = (p: Pos): Pos => {
    const b = blockOf(p);
    return b ? { rowId: visibleRows[b.r0].id, colId: columns[b.c0].id } : p;
  };

  // Rows with wrapped columns grow to fit their text: each row is measured as it's drawn. A merged
  // block is drawn from its first row, so that row stays drawn while any part of the block is in view.
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_H,
    overscan: 12,
    rangeExtractor: (r) => {
      const base = defaultRangeExtractor(r);
      const first = base[0] ?? 0;
      const extra = blocks.filter((b) => b.r0 < first && b.r1 >= first).map((b) => b.r0);
      return extra.length ? [...new Set([...extra, ...base])].sort((a, b) => a - b) : base;
    },
  });

  /** The selected block of cells as index ranges, grown to take in any merged block it touches. */
  const rect = useMemo(() => {
    if (!range) return null;
    const a = [rowIndex.get(range.anchor.rowId), colIndex.get(range.anchor.colId)];
    const f = [rowIndex.get(range.focus.rowId), colIndex.get(range.focus.colId)];
    if (a.some((x) => x === undefined) || f.some((x) => x === undefined)) return null;
    let [r0, r1] = [Math.min(a[0]!, f[0]!), Math.max(a[0]!, f[0]!)];
    let [c0, c1] = [Math.min(a[1]!, f[1]!), Math.max(a[1]!, f[1]!)];
    for (let grew = true; grew; ) {
      grew = false;
      for (const b of blocks) {
        if (b.r1 < r0 || b.r0 > r1 || b.c1 < c0 || b.c0 > c1) continue;
        if (b.r0 < r0 || b.r1 > r1 || b.c0 < c0 || b.c1 > c1) {
          [r0, r1, c0, c1] = [Math.min(r0, b.r0), Math.max(r1, b.r1), Math.min(c0, b.c0), Math.max(c1, b.c1)];
          grew = true;
        }
      }
    }
    return { r0, r1, c0, c1 };
  }, [range, rowIndex, colIndex, blocks]);
  const inRect = (r: number, c: number) => !!rect && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
  const rectCells = rect ? (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1) : 0;
  const rectRows = rect ? visibleRows.slice(rect.r0, rect.r1 + 1) : [];
  const rectCols = rect ? columns.slice(rect.c0, rect.c1 + 1) : [];
  const blocksInRect = rect ? blocks.filter((b) => inRect(b.r0, b.c0)) : [];
  const activeBlock = active ? blockOf(active) : undefined;
  /** Merged blocks the selection touches (or the one the cursor is on). */
  const toUnmerge: MergeBlock[] = rectCells > 1 ? blocksInRect : activeBlock ? [activeBlock] : [];
  const mergeProblem =
    !rect || rectCells < 2
      ? "Select more than one cell (Shift+click or drag)."
      : !canReorder || groups
        ? "Merging needs the table in its own order: clear the sort, filters, grouping and search first."
        : rectCols.some((c) => NOT_MERGEABLE.includes(c.type))
          ? "File columns and automatic columns can't be merged."
          : rect.c0 === 0 && rect.c1 > 0
            ? "The first column stays put when you scroll sideways, so it can only be merged down, not across."
            : blocksInRect.length === 1 && blocksInRect[0].r0 === rect.r0 && blocksInRect[0].r1 === rect.r1 && blocksInRect[0].c0 === rect.c0 && blocksInRect[0].c1 === rect.c1
              ? "These cells are already merged."
              : null;
  const hiddenMerges = merges.length > 0 && (!canReorder || !!groups);

  /** Excel's "Merge cells": keeps the top-left value (in every row of the first column) and clears the rest. */
  const mergeRect = async () => {
    if (!rect || mergeProblem) return;
    const [first, ...rest] = rectCols;
    const top = cellValue(first, rectRows[0]);
    let cleared = 0;
    rectRows.forEach((r, i) => {
      const v = cellValue(first, r);
      if (i > 0 && !isEmptyValue(v) && JSON.stringify(v) !== JSON.stringify(top)) cleared++;
      for (const c of rest) if (!isEmptyValue(cellValue(c, r))) cleared++;
    });
    if (cleared) {
      const kept = isEmptyValue(top) ? "The merged cell will be empty" : `Only the top-left value, “${cellText(first, top, people)}”, is kept`;
      const ok = await confirmDialog({
        title: "Merge cells?",
        message: `${kept}. ${cleared} other filled cell${cleared === 1 ? "" : "s"} will be cleared.\n\nYou can undo this from the table's history.`,
        confirmLabel: "Merge",
      });
      if (!ok) return;
    }
    for (const b of blocksInRect) await actions.unmergeCells(b.merge.id);
    await actions.mergeCells(
      rectRows.map((r) => r.id),
      rectCols.map((c) => c.id),
    );
    setRange(null);
    setActive({ rowId: rectRows[0].id, colId: first.id });
    focusGrid();
  };

  const unmerge = () => {
    for (const b of toUnmerge) void actions.unmergeCells(b.merge.id);
    focusGrid();
  };

  /** Delete on a selection: empties every cell in it (merged blocks as a whole). */
  const clearRect = async () => {
    if (!rect) return;
    for (const b of blocksInRect) void actions.setMergeValue(b.merge.id, null);
    const updates = rectRows
      .map((r, i) => {
        const values: CellValues = {};
        rectCols.forEach((c, j) => {
          if (!isAuto(c) && c.type !== "files" && !blockAt(rect.r0 + i, rect.c0 + j) && !isEmptyValue(cellValue(c, r))) values[c.id] = null;
        });
        return { id: r.id, values };
      })
      .filter((u) => Object.keys(u.values).length);
    for (let i = 0; i < updates.length; i += 10) await Promise.all(updates.slice(i, i + 10).map((u) => actions.setCells(u.id, u.values)));
  };

  // A drag that selects cells ends wherever the mouse is let go.
  useEffect(() => {
    const up = () => (dragFrom.current = null);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);
  const wrapping = columns.some((c) => c.options.wrap && WRAPPABLE.includes(c.type));

  // Forget selections of rows that are gone (deleted here or by someone else).
  useEffect(() => {
    const ids = new Set(rows.map((r) => r.id));
    setSelected((s) => ([...s].every((id) => ids.has(id)) ? s : new Set([...s].filter((id) => ids.has(id)))));
  }, [rows]);

  const cellEl = (p: Pos) => scroller.current?.querySelector<HTMLElement>(`[data-cell="${p.rowId}:${p.colId}"]`) ?? null;
  const focusGrid = () => scroller.current?.focus({ preventScroll: true });

  const goTo = useCallback(
    (p: Pos) => {
      setActive(p);
      const index = items.findIndex((i) => i.kind === "row" && i.row.id === p.rowId);
      if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
      requestAnimationFrame(() => cellEl(p)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    },
    [items, virtualizer],
  );

  const move = (dr: number, dc: number) => {
    if (!visibleRows.length || !columns.length) return;
    let r = Math.max(0, active ? (rowIndex.get(active.rowId) ?? 0) : 0);
    let c = Math.max(0, active ? (colIndex.get(active.colId) ?? 0) : 0);
    // Leaving a merged block: from its far edge, so one step gets out of it.
    const b = blockAt(r, c);
    if (b) [r, c] = [dr > 0 ? b.r1 : dr < 0 ? b.r0 : r, dc > 0 ? b.c1 : dc < 0 ? b.c0 : c];
    const nr = Math.max(0, Math.min(visibleRows.length - 1, r + dr));
    const nc = Math.max(0, Math.min(columns.length - 1, c + dc));
    setRange(null);
    goTo(toAnchor({ rowId: visibleRows[nr].id, colId: columns[nc].id }));
  };

  /** Shift+arrows: grow or shrink the selected block from where it started. */
  const extend = (dr: number, dc: number) => {
    if (!active) return;
    const focus = range?.focus ?? active;
    const nr = Math.max(0, Math.min(visibleRows.length - 1, (rowIndex.get(focus.rowId) ?? 0) + dr));
    const nc = Math.max(0, Math.min(columns.length - 1, (colIndex.get(focus.colId) ?? 0) + dc));
    const next = { rowId: visibleRows[nr].id, colId: columns[nc].id };
    setRange({ anchor: range?.anchor ?? active, focus: next });
    requestAnimationFrame(() => cellEl(next)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  };

  /** Sets one cell; a merged cell's value goes into every row of its block. */
  const writeCell = (rowId: string, colId: string, value: CellValue) => {
    const b = blockOf({ rowId, colId });
    return b ? actions.setMergeValue(b.merge.id, value) : actions.setCell(rowId, colId, value);
  };

  const startEdit = (p: Pos, seed?: string) => {
    const col = columns.find((c) => c.id === p.colId);
    const row = rows.find((r) => r.id === p.rowId);
    if (!col || !row || isAuto(col)) return;
    if (col.type === "checkbox") {
      writeCell(row.id, col.id, cellValue(col, row) !== true);
      return;
    }
    setActive(p);
    setEditing({ ...p, seed });
  };

  const commit = (p: Pos, value: CellValue, step: "down" | "right" | "left" | null) => {
    const row = rows.find((r) => r.id === p.rowId);
    const col = columns.find((c) => c.id === p.colId);
    setEditing(null);
    if (row && col && JSON.stringify(cellValue(col, row) ?? null) !== JSON.stringify(value ?? null)) writeCell(row.id, col.id, value);
    focusGrid();
    if (step === "down") move(1, 0);
    else if (step === "right") move(0, 1);
    else if (step === "left") move(0, -1);
  };

  const addRow = () => {
    const [id] = actions.addRows([{}]);
    if (columns[0]) requestAnimationFrame(() => goTo({ rowId: id, colId: columns[0].id }));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || e.target !== scroller.current) return;
    const mod = e.metaKey || e.ctrlKey;
    const arrows: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
    if (arrows[e.key]) return (e.preventDefault(), e.shiftKey ? extend(...arrows[e.key]) : move(...arrows[e.key]));
    if (e.key === "Tab") return (e.preventDefault(), move(0, e.shiftKey ? -1 : 1));
    if (e.key === "Escape") return (setSelected(new Set()), setRange(null));
    if ((e.key === "Backspace" || e.key === "Delete") && selected.size) return (e.preventDefault(), actions.deleteRows([...selected]));
    if ((e.key === "Backspace" || e.key === "Delete") && rectCells > 1) return (e.preventDefault(), void clearRect());
    if (!active) return;
    const col = columns.find((c) => c.id === active.colId);
    if (!col) return;
    if (e.key === "Enter" || e.key === "F2") return (e.preventDefault(), startEdit(active));
    if (e.key === " " && col.type === "checkbox") return (e.preventDefault(), startEdit(active));
    if ((e.key === "Backspace" || e.key === "Delete") && !isAuto(col)) return (e.preventDefault(), writeCell(active.rowId, col.id, null));
    if (!mod && e.key.length === 1 && TYPABLE.includes(col.type)) {
      e.preventDefault();
      startEdit(active, e.key);
    } else if (!mod && e.key.length === 1 && PICKER_TYPES.includes(col.type)) startEdit(active);
  };

  const onCopy = (e: React.ClipboardEvent) => {
    if (editing) return;
    const chosen = visibleRows.filter((r) => selected.has(r.id));
    let text = "";
    if (rect && rectCells > 1)
      // A merged block copies as its value in its top-left cell and blanks elsewhere, like Excel.
      text = toDelimited(
        visibleRows.slice(rect.r0, rect.r1 + 1).map((r, i) =>
          columns.slice(rect.c0, rect.c1 + 1).map((c, j) => {
            const b = blockAt(rect.r0 + i, rect.c0 + j);
            return b && (b.r0 !== rect.r0 + i || b.c0 !== rect.c0 + j) ? "" : cellRawText(c, cellValue(c, r), people);
          }),
        ),
        "\t",
      );
    else if (chosen.length)
      text = toDelimited(
        chosen.map((r) => columns.map((c) => cellRawText(c, cellValue(c, r), people))),
        "\t",
      );
    else if (active) {
      const r = rows.find((x) => x.id === active.rowId);
      const c = columns.find((x) => x.id === active.colId);
      if (r && c) text = cellRawText(c, cellValue(c, r), people);
    }
    if (!text) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", text);
  };

  /** A block of cells pasted at the active cell: fills right and down, adding rows (and new options) as needed. */
  const onPaste = async (e: React.ClipboardEvent) => {
    if (editing || !active) return;
    const pastedFiles = Array.from(e.clipboardData.files);
    if (pastedFiles.length && columns.find((c) => c.id === active.colId)?.type === "files") {
      e.preventDefault();
      return setEditing({ ...active, files: pastedFiles });
    }
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const block = /[\t\n]/.test(text) ? parseDelimited(text, "\t") : [[text]];
    const r0 = Math.max(
      0,
      visibleRows.findIndex((r) => r.id === active.rowId),
    );
    const c0 = Math.max(
      0,
      columns.findIndex((c) => c.id === active.colId),
    );
    const added = new Map<string, Choice[]>(columns.map((c) => [c.id, []]));
    const valuesFor = (cells: string[]) => {
      const values: CellValues = {};
      cells.forEach((cell, j) => {
        const col = columns[c0 + j];
        // Files are uploaded, never typed: pasted text leaves a Files cell as it is.
        if (col && !isAuto(col) && col.type !== "files") values[col.id] = valueFromText(col, cell, people, added.get(col.id));
      });
      return values;
    };
    const updates = block.map((cells, i) => ({ row: visibleRows[r0 + i], values: valuesFor(cells) }));
    // New options first, so the cells using them are accepted.
    for (const col of columns) {
      const extra = added.get(col.id)!;
      if (extra.length) await actions.updateColumn(col.id, { options: { ...col.options, choices: [...(col.options.choices ?? []), ...extra] } });
    }
    const existing = updates.filter((u) => u.row);
    for (let i = 0; i < existing.length; i += 10) await Promise.all(existing.slice(i, i + 10).map((u) => actions.setCells(u.row!.id, u.values)));
    const extraRows = updates.filter((u) => !u.row).map((u) => ({ values: u.values }));
    if (extraRows.length) actions.addRows(extraRows);
  };

  const startResize = (col: ColumnDTO, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const start = width(col);
    let next = start;
    const onMove = (ev: PointerEvent) => {
      next = Math.max(60, Math.min(1200, start + ev.clientX - startX));
      setWidths((w) => ({ ...w, [col.id]: next }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (next !== start)
        void actions.updateColumn(col.id, { width: Math.round(next) }).then(() =>
          setWidths((w) => {
            const rest = { ...w };
            delete rest[col.id];
            return rest;
          }),
        );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const dropOn = (target: RowDTO) => {
    if (!dragging || dragging === target.id) return;
    const ordered = rows.filter((r) => r.id !== dragging);
    const from = rows.findIndex((r) => r.id === dragging);
    const to = rows.findIndex((r) => r.id === target.id);
    const at = ordered.findIndex((r) => r.id === target.id) + (from < to ? 1 : 0);
    actions.moveRow(dragging, positionBetween(ordered[at - 1]?.position, ordered[at]?.position));
    setDragging(null);
  };

  const columnActions = (col: ColumnDTO, index: number) => ({
    rename: (name: string) => actions.updateColumn(col.id, { name }),
    changeType: (type: ColumnType) => actions.updateColumn(col.id, { type }),
    setOptions: (options: ColumnDTO["options"]) => actions.updateColumn(col.id, { options }),
    sort: (dir: "asc" | "desc") => onSort(col.id, dir),
    hide: () => onHide(col.id),
    insert: (side: "left" | "right") => {
      const neighbour = side === "left" ? columns[index - 1] : columns[index + 1];
      const position = side === "left" ? positionBetween(neighbour?.position, col.position) : positionBetween(col.position, neighbour?.position);
      actions.addColumn({ name: "New column", type: "text", position });
    },
    move: (dir: "left" | "right") => {
      const [a, b] = dir === "left" ? [columns[index - 2], columns[index - 1]] : [columns[index + 1], columns[index + 2]];
      actions.updateColumn(col.id, { position: positionBetween(a?.position, b?.position) });
    },
    remove: () => actions.deleteColumn(col.id),
  });

  const pickerFor = editing && columns.find((c) => c.id === editing.colId && PICKER_TYPES.includes(c.type));
  const pickerRow = pickerFor && rows.find((r) => r.id === editing!.rowId);
  const filesFor = editing && columns.find((c) => c.id === editing.colId && c.type === "files");
  const filesRow = filesFor && rows.find((r) => r.id === editing!.rowId);
  const allSelected = visibleRows.length > 0 && visibleRows.every((r) => selected.has(r.id));

  return (
    // The selection bars float over the bottom of the grid, so selecting never pushes the table around.
    <div className="relative flex min-h-0 flex-1 flex-col">
      {(rectCells > 1 || activeBlock || hiddenMerges) && selected.size === 0 && (
        <div className="absolute bottom-3 left-1/2 z-30 flex min-h-10 max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1 text-sm shadow-lg">
          {rectCells > 1 && (
            <span className="font-medium tabular-nums">
              {rect!.r1 - rect!.r0 + 1} × {rect!.c1 - rect!.c0 + 1} cells
            </span>
          )}
          {rectCells > 1 && (
            <Button variant="ghost" className="h-7 px-2" onClick={mergeRect} disabled={!!mergeProblem} title={mergeProblem ?? "Merge into one cell"}>
              <Combine className="size-3.5" /> Merge cells
            </Button>
          )}
          {toUnmerge.length > 0 && (
            <Button variant="ghost" className="h-7 px-2" onClick={unmerge}>
              <SquareSplitHorizontal className="size-3.5" /> Unmerge
            </Button>
          )}
          {rectCells > 1 && (
            <Button variant="ghost" className="h-7 px-2" onClick={() => void clearRect()}>
              <Eraser className="size-3.5" /> Clear
            </Button>
          )}
          {hiddenMerges && <span className="text-xs text-muted">Merged cells show when the view isn&apos;t sorted, filtered, grouped or searched.</span>}
          {rectCells > 1 && (
            <button className="text-xs text-muted hover:text-foreground" onClick={() => (setRange(null), focusGrid())}>
              Clear selection
            </button>
          )}
        </div>
      )}
      {selected.size > 0 && (
        <div className="absolute bottom-3 left-1/2 z-30 flex min-h-10 max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-accent/30 bg-surface px-3 py-1.5 text-sm shadow-lg">
          <span className="font-medium">{selected.size} selected</span>
          <Button variant="ghost" className="h-7 px-2 text-danger" onClick={() => actions.deleteRows([...selected])}>
            <Trash2 className="size-3.5" /> Delete
          </Button>
          <button className="ml-auto text-muted hover:text-foreground" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}
      <div
        ref={scroller}
        tabIndex={0}
        role="grid"
        aria-rowcount={visibleRows.length + 1}
        aria-colcount={columns.length}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onPaste={onPaste}
        className="relative min-h-0 flex-1 overflow-auto rounded-xl border border-border bg-surface outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <div style={{ width: total, minWidth: "100%" }}>
          {/* Header */}
          <div role="row" className="sticky top-0 z-20 flex border-b border-border bg-surface text-xs font-medium text-muted" style={{ height: ROW_H }}>
            <div className="sticky left-0 z-10 flex shrink-0 items-center justify-center border-r border-border bg-surface" style={{ width: GUTTER }}>
              <input
                type="checkbox"
                aria-label="Select all rows"
                className="size-3.5 accent-accent"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(visibleRows.map((r) => r.id)))}
              />
            </div>
            {columns.map((col, i) => {
              const Icon = TYPE_ICONS[col.type];
              return (
                <div
                  key={col.id}
                  role="columnheader"
                  className={cn("group/h relative flex shrink-0 items-center border-r border-border bg-surface", i === 0 && "sticky z-10")}
                  style={{ width: width(col), left: i === 0 ? GUTTER : undefined }}
                >
                  <button
                    onClick={(e) => setMenu({ col, anchor: e.currentTarget })}
                    className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left hover:bg-foreground/5 hover:text-foreground"
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="truncate">{col.name}</span>
                  </button>
                  <span
                    role="separator"
                    aria-label={`Resize ${col.name}`}
                    onPointerDown={(e) => startResize(col, e)}
                    className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize opacity-0 hover:bg-accent/40 hover:opacity-100 group-hover/h:opacity-60"
                  />
                </div>
              );
            })}
            <button
              onClick={(e) => setAdding(e.currentTarget)}
              className="flex shrink-0 items-center justify-center hover:bg-foreground/5 hover:text-foreground"
              style={{ width: ADD_COL }}
              aria-label="Add column"
            >
              <Plus className="size-4" />
            </button>
          </div>

          {/* Body: only the rows in view are drawn */}
          <div className="select-none" style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((v) => {
              const item = items[v.index];
              // `top`, not a transform: a transform would put each row on its own layer, and a merged block
              // drawn from its first row has to cover the rows below it.
              const style = { position: "absolute" as const, top: v.start, left: 0, width: "100%", height: ROW_H };
              if (item.kind === "add") {
                return (
                  <button key="add" style={style} onClick={addRow} className="flex items-center gap-1.5 px-3 text-sm text-muted hover:bg-foreground/5 hover:text-foreground">
                    <Plus className="size-4" /> New row
                  </button>
                );
              }
              if (item.kind === "group") {
                const g = item.group;
                const open = !collapsed.has(g.key);
                return (
                  <button
                    key={`g:${g.key}`}
                    style={style}
                    aria-expanded={open}
                    onClick={() => setCollapsed((s) => (open ? new Set(s).add(g.key) : new Set([...s].filter((k) => k !== g.key))))}
                    className="flex items-center gap-2 border-b border-border bg-background px-2 text-sm font-medium"
                  >
                    {open ? <ChevronDown className="size-4 text-muted" /> : <ChevronRight className="size-4 text-muted" />}
                    {g.color ? <Chip label={g.label} color={g.color} /> : <span>{g.label}</span>}
                    <span className="text-xs text-muted">{g.rows.length}</span>
                  </button>
                );
              }
              const row = item.row;
              const isSelected = selected.has(row.id);
              return (
                <div
                  key={row.id}
                  role="row"
                  ref={virtualizer.measureElement}
                  data-index={v.index}
                  style={{ ...style, height: undefined, minHeight: ROW_H }}
                  onDragOver={(e) => dragging && e.preventDefault()}
                  onDrop={() => dropOn(row)}
                  className={cn("group/r flex border-b border-border text-sm", isSelected ? "bg-accent/5" : "hover:bg-foreground/[0.02]", dragging === row.id && "opacity-40")}
                >
                  <div
                    className={cn("sticky left-0 z-10 flex shrink-0 gap-0.5 border-r border-border px-1", wrapping ? "items-start pt-[11px]" : "items-center", isSelected ? "bg-accent/5" : "bg-surface")}
                    style={{ width: GUTTER }}
                  >
                    {canReorder ? (
                      <span
                        draggable
                        onDragStart={() => setDragging(row.id)}
                        onDragEnd={() => setDragging(null)}
                        className="cursor-grab text-muted opacity-0 group-hover/r:opacity-100"
                        aria-hidden
                      >
                        <GripVertical className="size-3.5" />
                      </span>
                    ) : (
                      <span className="w-3.5" />
                    )}
                    <input
                      type="checkbox"
                      aria-label="Select row"
                      className={cn("size-3.5 accent-accent", !isSelected && "opacity-0 focus:opacity-100 group-hover/r:opacity-100")}
                      checked={isSelected}
                      onChange={() => setSelected((s) => (isSelected ? new Set([...s].filter((id) => id !== row.id)) : new Set(s).add(row.id)))}
                    />
                    <button
                      onClick={() => onOpenRow(row.id)}
                      aria-label="Open row"
                      className="ml-auto rounded p-0.5 text-muted opacity-0 hover:text-accent focus:opacity-100 group-hover/r:opacity-100"
                    >
                      <Maximize2 className="size-3" />
                    </button>
                  </div>
                  {columns.map((col, i) => {
                    const p = { rowId: row.id, colId: col.id };
                    const ri = rowIndex.get(row.id) ?? -1;
                    const block = blockAt(ri, i);
                    const sticky = i === 0 && cn("sticky", isSelected ? "bg-accent/5" : "bg-surface");
                    // Under a merged block (not its top-left): an empty spacer the block is drawn over.
                    if (block && (block.r0 !== ri || block.c0 !== i)) {
                      return <div key={col.id} aria-hidden className={cn("relative shrink-0 border-r border-border", sticky, i === 0 && "z-[5]")} style={{ width: width(col), left: i === 0 ? GUTTER : undefined }} />;
                    }
                    const isActive = active?.rowId === row.id && active.colId === col.id;
                    const isEditing = editing?.rowId === row.id && editing.colId === col.id && TYPABLE.includes(col.type);
                    const tinted = rectCells > 1 && inRect(ri, i);
                    const wrap = !!col.options.wrap && WRAPPABLE.includes(col.type);
                    const content = isEditing ? (
                      <InlineEditor
                        col={col}
                        initial={cellValue(col, row)}
                        seed={editing.seed}
                        onCommit={(value, step) => commit(p, value, step)}
                        onCancel={() => (setEditing(null), focusGrid())}
                      />
                    ) : (
                      <CellView col={col} row={row} people={people} wrap={wrap} />
                    );
                    return (
                      <div
                        key={col.id}
                        role="gridcell"
                        data-cell={`${row.id}:${col.id}`}
                        aria-selected={isActive || tinted}
                        onMouseDown={(e) => {
                          if (e.button !== 0) return;
                          if (e.shiftKey && active) {
                            e.preventDefault();
                            setRange({ anchor: range?.anchor ?? active, focus: p });
                            return;
                          }
                          wasActive.current = isActive; // a second click on the same cell edits it
                          setActive(p);
                          setRange(null);
                          dragFrom.current = p;
                        }}
                        onMouseEnter={(e) => {
                          if (dragFrom.current && e.buttons === 1 && !editing && (dragFrom.current.rowId !== p.rowId || dragFrom.current.colId !== p.colId))
                            setRange({ anchor: dragFrom.current, focus: p });
                        }}
                        onClick={(e) => {
                          focusGrid();
                          if (e.shiftKey) return;
                          if (col.type === "checkbox" || (wasActive.current && !isEditing)) startEdit(p);
                        }}
                        onDoubleClick={() => startEdit(p)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (!inRect(ri, i)) {
                            setActive(p);
                            setRange(null);
                          }
                          setCellMenu(e.currentTarget);
                        }}
                        onDragOver={(e) => {
                          if (col.type !== "files" || !Array.from(e.dataTransfer.types).includes("Files")) return;
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onDrop={(e) => {
                          if (col.type !== "files" || !e.dataTransfer.files.length) return;
                          e.preventDefault();
                          e.stopPropagation();
                          setActive(p);
                          setEditing({ ...p, files: Array.from(e.dataTransfer.files) });
                        }}
                        className={cn(
                          "relative flex shrink-0 border-r border-border",
                          // Tall rows: everything lines up at the top, like the first line of the wrapped text.
                          wrapping ? "items-start" : "items-center",
                          wrapping && !isEditing && !block && "min-h-[35px] py-[7px]",
                          !isEditing && !block && "px-2",
                          i === 0 && "font-medium",
                          sticky,
                          // A merged block in the first column is drawn over the rows below it, so it sits above theirs.
                          i === 0 && (block ? "z-[6]" : "z-[5]"),
                          isActive && !isEditing && !block && "ring-2 ring-accent ring-inset",
                          isAuto(col) && "text-muted",
                        )}
                        style={{ width: width(col), left: i === 0 ? GUTTER : undefined }}
                      >
                        {block ? (
                          // The merged block: one cell as tall and wide as the rows and columns it covers.
                          <div
                            className={cn(
                              "absolute left-0 top-0 z-[3] flex border-b border-r border-border bg-surface",
                              !isEditing && "overflow-hidden",
                              wrapping ? "items-start" : "items-center",
                              !isEditing && "px-2",
                              wrapping && !isEditing && "py-[7px]",
                              isActive && !isEditing && "ring-2 ring-accent ring-inset",
                            )}
                            style={{
                              width: columns.slice(block.c0, block.c1 + 1).reduce((n, c) => n + width(c), 0),
                              height: (virtualizer.measurementsCache[block.r1]?.end ?? 0) - (virtualizer.measurementsCache[block.r0]?.start ?? 0),
                            }}
                          >
                            {tinted && <span className="pointer-events-none absolute inset-0 bg-accent/10" />}
                            {content}
                          </div>
                        ) : (
                          <>
                            {tinted && <span className="pointer-events-none absolute inset-0 bg-accent/10" />}
                            {content}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {pickerFor && pickerRow && (
        <Picker
          col={pickerFor}
          value={cellValue(pickerFor, pickerRow)}
          anchor={cellEl(editing!)}
          people={people}
          onChange={(value) => writeCell(pickerRow.id, pickerFor.id, value)}
          onAddChoice={(choice) => void actions.updateColumn(pickerFor.id, { options: { ...pickerFor.options, choices: [...(pickerFor.options.choices ?? []), choice] } })}
          onClose={() => (setEditing(null), focusGrid())}
        />
      )}
      {filesFor && filesRow && (
        <Floating anchor={cellEl(editing!)} onClose={() => (setEditing(null), focusGrid())} width={340}>
          <FilesPanel
            key={`${filesRow.id}:${filesFor.id}`}
            tableId={tableId}
            files={(cellValue(filesFor, filesRow) as FileRef[] | null) ?? []}
            initial={editing!.files}
            onAdd={(file) => actions.addFile(filesRow.id, filesFor.id, file)}
            onRemove={(file) => actions.removeFile(filesRow.id, filesFor.id, file.id)}
            className="p-1"
          />
        </Floating>
      )}
      {menu && (
        <ColumnMenu
          key={menu.col.id}
          col={columns.find((c) => c.id === menu.col.id) ?? menu.col}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          actions={columnActions(
            menu.col,
            columns.findIndex((c) => c.id === menu.col.id),
          )}
          canMove={{ left: columns.findIndex((c) => c.id === menu.col.id) > 0, right: columns.findIndex((c) => c.id === menu.col.id) < columns.length - 1 }}
        />
      )}
      {adding && <AddColumn anchor={adding} onClose={() => setAdding(null)} onAdd={(name, type) => actions.addColumn({ name, type })} />}
      {cellMenu && (
        <Floating anchor={cellMenu} onClose={() => (setCellMenu(null), focusGrid())} width={220}>
          <MenuItem icon={Combine} disabled={!!mergeProblem} onClick={() => (setCellMenu(null), void mergeRect())}>
            Merge cells
          </MenuItem>
          {mergeProblem && rectCells > 1 && <p className="px-2 pb-1 text-xs text-muted">{mergeProblem}</p>}
          <MenuItem icon={SquareSplitHorizontal} disabled={!toUnmerge.length} onClick={() => (setCellMenu(null), unmerge())}>
            Unmerge
          </MenuItem>
          <MenuItem icon={Eraser} disabled={rectCells < 2} onClick={() => (setCellMenu(null), void clearRect())}>
            Clear cells
          </MenuItem>
          {active && (
            <MenuItem icon={Maximize2} onClick={() => (setCellMenu(null), onOpenRow(active.rowId))}>
              Open row
            </MenuItem>
          )}
        </Floating>
      )}
    </div>
  );
}

function AddColumn({ anchor, onClose, onAdd }: { anchor: HTMLElement; onClose: () => void; onAdd: (name: string, type: ColumnType) => void }) {
  const [name, setName] = useState("");
  const filesOn = useFeature("files");
  const add = (type: ColumnType) => {
    onAdd(name.trim() || COLUMN_TYPES[type].label, type);
    onClose();
  };
  return (
    <Floating anchor={anchor} onClose={onClose} width={240}>
      <input
        autoFocus
        value={name}
        maxLength={100}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add("text")}
        placeholder="Column name"
        className="mb-1 h-8 w-full rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-accent"
      />
      <p className="px-2 pb-1 pt-1 text-xs text-muted">Type</p>
      {COLUMN_TYPE_KEYS.filter((t) => t !== "files" || filesOn).map((t) => {
        const Icon = TYPE_ICONS[t];
        return (
          <button key={t} onClick={() => add(t)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5">
            <Icon className="size-4 text-muted" /> {COLUMN_TYPES[t].label}
          </button>
        );
      })}
    </Floating>
  );
}
