"use client";

import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, Link2, Trash2, X } from "lucide-react";
import { AUTO_COLUMN_TYPES, type CellValue, type ColumnDTO, type FileRef, type RowDTO } from "@orbit/shared";
import { cellValue } from "@/lib/table-query";
import { parseDate, parseNumber } from "@/lib/table-csv";
import type { useTableActions } from "@/lib/tables";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { HistoryList } from "./history";
import { FilesPanel } from "./files";
import { CellView, Picker, PICKER_TYPES, TYPE_ICONS, type Directory } from "./cells";

type Actions = ReturnType<typeof useTableActions>;

/** One row with room for every field (long text, many tags), opened from the grid or a link (?row=). */
export function RowPanel({
  tableId,
  row,
  columns,
  people,
  actions,
  onClose,
  onStep,
  position,
}: {
  tableId: string;
  row: RowDTO;
  columns: ColumnDTO[];
  people: Directory;
  actions: Actions;
  onClose: () => void;
  onStep: (dir: -1 | 1) => void;
  position: { index: number; count: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, onClose);
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<"fields" | "history">("fields");
  const [title, ...rest] = columns;
  const by = row.createdById ? people.get(row.createdById)?.name : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal aria-label="Row details" className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface shadow-2xl">
        <div className="flex items-center gap-1 border-b border-border px-3 py-2">
          <Button variant="ghost" className="h-8 px-2" aria-label="Previous row" disabled={position.index <= 0} onClick={() => onStep(-1)}>
            <ChevronUp className="size-4" />
          </Button>
          <Button variant="ghost" className="h-8 px-2" aria-label="Next row" disabled={position.index >= position.count - 1} onClick={() => onStep(1)}>
            <ChevronDown className="size-4" />
          </Button>
          <span className="text-xs text-muted">{position.index >= 0 ? `${position.index + 1} of ${position.count}` : "Hidden by this view"}</span>
          <span className="ml-auto" />
          <Button
            variant="ghost"
            className="h-8 px-2 text-xs"
            onClick={() => {
              const url = new URL(window.location.href);
              url.searchParams.set("row", row.id);
              navigator.clipboard.writeText(url.toString());
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <Link2 className="size-3.5" /> {copied ? "Copied" : "Copy link"}
          </Button>
          <Button variant="ghost" className="h-8 px-2 text-danger" aria-label="Delete row" onClick={() => (actions.deleteRows([row.id]), onClose())}>
            <Trash2 className="size-4" />
          </Button>
          <Button variant="ghost" className="h-8 px-2" aria-label="Close" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>

        <div role="tablist" aria-label="Row" className="flex gap-1 border-b border-border px-4">
          {(["fields", "history"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn("-mb-px border-b-2 px-2 py-2 text-sm", tab === t ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground")}
            >
              {t === "fields" ? "Fields" : "History"}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === "history" ? (
            <HistoryList tableId={tableId} people={people} rowId={row.id} row={row} />
          ) : (
            <>
              {title && <Field key={`${row.id}:${title.id}`} tableId={tableId} col={title} row={row} people={people} actions={actions} big />}
              <div className="mt-4 space-y-3">
                {rest.map((col) => (
                  <Field key={`${row.id}:${col.id}`} tableId={tableId} col={col} row={row} people={people} actions={actions} />
                ))}
              </div>
              <p className="mt-6 text-xs text-muted">
                Added {new Date(row.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                {by && ` by ${by}`} · edited {new Date(row.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ tableId, col, row, people, actions, big }: { tableId: string; col: ColumnDTO; row: RowDTO; people: Directory; actions: Actions; big?: boolean }) {
  const Icon = TYPE_ICONS[col.type];
  const value = cellValue(col, row);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const save = (next: CellValue) => JSON.stringify(next ?? null) !== JSON.stringify(value ?? null) && actions.setCell(row.id, col.id, next);
  const id = `field-${col.id}`;
  const input = "w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm hover:border-border focus:border-accent focus:outline-none";

  let editor: React.ReactNode;
  if (AUTO_COLUMN_TYPES.includes(col.type))
    editor = (
      <div className="px-2 py-1.5 text-sm">
        <CellView col={col} row={row} people={people} />
      </div>
    );
  else if (col.type === "checkbox")
    editor = (
      <button id={id} onClick={() => save(value !== true)} className="px-2 py-1.5" aria-pressed={value === true}>
        <CellView col={col} row={row} people={people} />
      </button>
    );
  else if (col.type === "files")
    editor = (
      <FilesPanel
        tableId={tableId}
        files={(value as FileRef[] | null) ?? []}
        onAdd={(file) => actions.addFile(row.id, col.id, file)}
        onRemove={(file) => actions.removeFile(row.id, col.id, file.id)}
      />
    );
  else if (PICKER_TYPES.includes(col.type))
    editor = (
      <>
        <button id={id} onClick={(e) => setPicking(e.currentTarget)} className={`${input} min-h-9 text-left`}>
          <CellView col={col} row={row} people={people} wrap />
          {(value === null || (Array.isArray(value) && !value.length)) && <span className="text-muted">Empty</span>}
        </button>
        {picking && (
          <Picker
            col={col}
            value={value}
            anchor={picking}
            people={people}
            onChange={save}
            onAddChoice={(choice) => void actions.updateColumn(col.id, { options: { ...col.options, choices: [...(col.options.choices ?? []), choice] } })}
            onClose={() => setPicking(null)}
          />
        )}
      </>
    );
  else if (col.type === "text")
    editor = (
      <textarea
        id={id}
        defaultValue={(value as string) ?? ""}
        placeholder="Empty"
        rows={big ? 1 : Math.min(8, Math.max(1, String(value ?? "").split("\n").length))}
        onBlur={(e) => save(e.target.value.trim() ? e.target.value : null)}
        className={`${input} resize-y ${big ? "text-xl font-semibold" : ""}`}
      />
    );
  else
    editor = (
      <input
        id={id}
        type={col.type === "date" ? "date" : col.type === "email" ? "email" : col.type === "url" ? "url" : "text"}
        inputMode={col.type === "number" ? "decimal" : undefined}
        defaultValue={value === null ? "" : String(value)}
        placeholder="Empty"
        onBlur={(e) => {
          const t = e.target.value.trim();
          save(!t ? null : col.type === "number" ? parseNumber(t) : col.type === "date" ? parseDate(t) : t);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={input}
      />
    );

  if (big) return <div aria-label={col.name}>{editor}</div>;
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-start gap-2">
      <label htmlFor={id} className="flex items-center gap-1.5 pt-2 text-xs text-muted">
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{col.name}</span>
      </label>
      <div className="min-w-0">{editor}</div>
    </div>
  );
}
