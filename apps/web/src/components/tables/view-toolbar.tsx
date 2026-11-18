"use client";

import { ArrowUpDown, Download, EyeOff, Filter, Layers, MoreHorizontal, Plus, Search, Trash2, Upload, X } from "lucide-react";
import type { ColumnDTO, FilterOp, ViewConfig } from "@orbit/shared";
import { FILTER_OP_LABELS, FILTER_OPS_FOR, GROUPABLE, opNeedsValue } from "@/lib/table-query";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";
import { MenuItem, Popover } from "@/components/notes/popover";
import type { Directory } from "./cells";

const select = "h-8 min-w-0 rounded-lg border border-border bg-surface px-1.5 text-sm";
const toolButton = (active: boolean) => cn("h-8 gap-1.5 px-2.5 text-sm", active && "border-accent/40 bg-accent/10 text-accent");

/** Search box and the view's sort, filter, group and hide settings (saved on the view for everyone). */
export function ViewToolbar({
  columns,
  config,
  onConfig,
  search,
  onSearch,
  people,
  onNewRow,
  onImport,
  onExport,
  onArchive,
}: {
  columns: ColumnDTO[];
  config: ViewConfig;
  onConfig: (next: ViewConfig) => void;
  search: string;
  onSearch: (q: string) => void;
  people: Directory;
  onNewRow: () => void;
  onImport: () => void;
  onExport: () => void;
  onArchive?: () => void;
}) {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const sorts = config.sorts.filter((s) => byId.has(s.columnId));
  const filters = config.filters.filter((f) => byId.has(f.columnId));
  const hidden = config.hidden.filter((h) => byId.has(h));
  const group = config.groupBy && byId.get(config.groupBy);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-40 flex-1 sm:max-w-64">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search this table"
          aria-label="Search this table"
          className="h-8 w-full rounded-lg border border-border bg-surface pl-8 pr-7 text-sm outline-none focus:border-accent"
        />
        {search && (
          <button onClick={() => onSearch("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-foreground" aria-label="Clear search">
            <X className="size-3.5" />
          </button>
        )}
      </label>

      <Popover
        trigger={({ toggle }) => (
          <Button variant="outline" className={toolButton(filters.length > 0)} onClick={toggle}>
            <Filter className="size-3.5" /> Filter{filters.length > 0 && ` · ${filters.length}`}
          </Button>
        )}
        panelClassName="w-[min(92vw,460px)] p-2"
      >
        {() => (
          <div className="space-y-2">
            {!filters.length && <p className="px-1 text-sm text-muted">Show only rows that match every condition.</p>}
            {config.filters.map((f, i) =>
              byId.has(f.columnId) ? (
                <FilterRow
                  key={i}
                  columns={columns}
                  filter={f}
                  people={people}
                  onChange={(next) => onConfig({ ...config, filters: config.filters.map((x, j) => (j === i ? next : x)) })}
                  onRemove={() => onConfig({ ...config, filters: config.filters.filter((_, j) => j !== i) })}
                />
              ) : null,
            )}
            <Button
              variant="ghost"
              className="h-8 text-sm"
              onClick={() => {
                const c = columns[0];
                onConfig({ ...config, filters: [...config.filters, { columnId: c.id, op: FILTER_OPS_FOR[c.type][0], value: null }] });
              }}
            >
              <Plus className="size-3.5" /> Add condition
            </Button>
          </div>
        )}
      </Popover>

      <Popover
        trigger={({ toggle }) => (
          <Button variant="outline" className={toolButton(sorts.length > 0)} onClick={toggle}>
            <ArrowUpDown className="size-3.5" /> Sort{sorts.length > 0 && ` · ${sorts.length}`}
          </Button>
        )}
        panelClassName="w-[min(92vw,380px)] p-2"
      >
        {() => (
          <div className="space-y-2">
            {!sorts.length && <p className="px-1 text-sm text-muted">Rows keep their own order until you sort them.</p>}
            {config.sorts.map((s, i) =>
              byId.has(s.columnId) ? (
                <div key={i} className="flex items-center gap-1.5">
                  <span className="w-12 shrink-0 text-xs text-muted">{i === 0 ? "Sort by" : "then"}</span>
                  <select
                    aria-label="Column"
                    value={s.columnId}
                    onChange={(e) => onConfig({ ...config, sorts: config.sorts.map((x, j) => (j === i ? { ...x, columnId: e.target.value } : x)) })}
                    className={cn(select, "flex-1")}
                  >
                    {columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Direction"
                    value={s.dir}
                    onChange={(e) => onConfig({ ...config, sorts: config.sorts.map((x, j) => (j === i ? { ...x, dir: e.target.value as "asc" | "desc" } : x)) })}
                    className={select}
                  >
                    <option value="asc">A → Z, 1 → 9</option>
                    <option value="desc">Z → A, 9 → 1</option>
                  </select>
                  <button
                    aria-label="Remove sort"
                    onClick={() => onConfig({ ...config, sorts: config.sorts.filter((_, j) => j !== i) })}
                    className="rounded p-1 text-muted hover:text-danger"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ) : null,
            )}
            {config.sorts.length < 5 && (
              <Button
                variant="ghost"
                className="h-8 text-sm"
                onClick={() =>
                  onConfig({
                    ...config,
                    sorts: [...config.sorts, { columnId: (columns.find((c) => !config.sorts.some((s) => s.columnId === c.id)) ?? columns[0]).id, dir: "asc" }],
                  })
                }
              >
                <Plus className="size-3.5" /> Add sort
              </Button>
            )}
          </div>
        )}
      </Popover>

      <Popover
        trigger={({ toggle }) => (
          <Button variant="outline" className={toolButton(!!group)} onClick={toggle}>
            <Layers className="size-3.5" /> Group{group && `: ${group.name}`}
          </Button>
        )}
        panelClassName="w-56"
      >
        {(close) => (
          <div role="menu">
            <MenuItem icon={X} onClick={() => (onConfig({ ...config, groupBy: null }), close())}>
              No grouping
            </MenuItem>
            {columns
              .filter((c) => GROUPABLE.includes(c.type))
              .map((c) => (
                <MenuItem key={c.id} icon={Layers} onClick={() => (onConfig({ ...config, groupBy: c.id }), close())}>
                  <span className={cn(config.groupBy === c.id && "font-medium text-accent")}>{c.name}</span>
                </MenuItem>
              ))}
          </div>
        )}
      </Popover>

      <Popover
        trigger={({ toggle }) => (
          <Button variant="outline" className={toolButton(hidden.length > 0)} onClick={toggle}>
            <EyeOff className="size-3.5" /> Hide{hidden.length > 0 && ` · ${hidden.length}`}
          </Button>
        )}
        panelClassName="w-60 p-2"
      >
        {() => (
          <div className="space-y-0.5">
            {columns.map((c, i) => (
              <label key={c.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-sm hover:bg-foreground/5">
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={!config.hidden.includes(c.id)}
                  disabled={i === 0} // the first column stays: it names the row
                  onChange={(e) => onConfig({ ...config, hidden: e.target.checked ? config.hidden.filter((h) => h !== c.id) : [...config.hidden, c.id] })}
                />
                <span className="truncate">{c.name}</span>
              </label>
            ))}
          </div>
        )}
      </Popover>

      <span className="ml-auto" />
      <Button className="h-8 px-2.5 text-sm" onClick={onNewRow}>
        <Plus className="size-4" /> New row
      </Button>
      <Popover
        align="right"
        trigger={({ toggle }) => (
          <Button variant="ghost" className="h-8 px-2" onClick={toggle} aria-label="More">
            <MoreHorizontal className="size-4" />
          </Button>
        )}
        panelClassName="w-52"
      >
        {(close) => (
          <div role="menu">
            <MenuItem icon={Upload} onClick={() => (onImport(), close())}>
              Import CSV…
            </MenuItem>
            <MenuItem icon={Download} onClick={() => (onExport(), close())}>
              Export this view (CSV)
            </MenuItem>
            {onArchive && (
              <MenuItem icon={Trash2} danger onClick={() => (onArchive(), close())}>
                Move table to trash
              </MenuItem>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}

function FilterRow({
  columns,
  filter,
  people,
  onChange,
  onRemove,
}: {
  columns: ColumnDTO[];
  filter: ViewConfig["filters"][number];
  people: Directory;
  onChange: (f: ViewConfig["filters"][number]) => void;
  onRemove: () => void;
}) {
  const col = columns.find((c) => c.id === filter.columnId)!;
  const ops = FILTER_OPS_FOR[col.type];
  const value = filter.value ?? "";
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
      <select
        aria-label="Column"
        value={col.id}
        onChange={(e) => {
          const next = columns.find((c) => c.id === e.target.value)!;
          onChange({ columnId: next.id, op: FILTER_OPS_FOR[next.type][0], value: null });
        }}
        className={cn(select, "w-32")}
      >
        {columns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Condition"
        value={ops.includes(filter.op) ? filter.op : ops[0]}
        onChange={(e) => onChange({ ...filter, op: e.target.value as FilterOp })}
        className={cn(select, "w-36")}
      >
        {ops.map((op) => (
          <option key={op} value={op}>
            {FILTER_OP_LABELS[op]}
          </option>
        ))}
      </select>
      {opNeedsValue(filter.op) &&
        (col.type === "select" || col.type === "multi" ? (
          <select aria-label="Value" value={String(value)} onChange={(e) => onChange({ ...filter, value: e.target.value || null })} className={cn(select, "flex-1")}>
            <option value="">Choose…</option>
            {(col.options.choices ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        ) : col.type === "person" || col.type === "created_by" ? (
          <select aria-label="Value" value={String(value)} onChange={(e) => onChange({ ...filter, value: e.target.value || null })} className={cn(select, "flex-1")}>
            <option value="">Choose…</option>
            {[...people].map(([id, p]) => (
              <option key={id} value={id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            aria-label="Value"
            type={col.type === "date" || col.type === "last_edited" ? "date" : col.type === "number" ? "number" : "text"}
            value={String(value)}
            onChange={(e) => onChange({ ...filter, value: e.target.value === "" ? null : col.type === "number" ? Number(e.target.value) : e.target.value })}
            className={cn(select, "min-w-24 flex-1 px-2")}
          />
        ))}
      <button aria-label="Remove condition" onClick={onRemove} className="rounded p-1 text-muted hover:text-danger">
        <X className="size-4" />
      </button>
    </div>
  );
}
