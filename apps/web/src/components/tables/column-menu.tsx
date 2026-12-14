"use client";

import { useState } from "react";
import { ArrowDownWideNarrow, ArrowLeft, ArrowRight, ArrowUpNarrowWide, EyeOff, Plus, Trash2, WrapText, X } from "lucide-react";
import { AUTO_COLUMN_TYPES, CHOICE_COLORS, COLUMN_TYPE_KEYS, COLUMN_TYPES, type Choice, type ColumnDTO, type ColumnOptions, type ColumnType } from "@orbit/shared";
import { cn } from "@/lib/cn";
import { confirmDialog } from "@/lib/confirm";
import { CHOICE_DOT, Floating } from "./floating";
import { TYPE_ICONS } from "./cells";
import { useFeature } from "@/lib/company";

export interface ColumnMenuActions {
  rename: (name: string) => void;
  changeType: (type: ColumnType) => void;
  setOptions: (options: ColumnOptions) => void;
  sort: (dir: "asc" | "desc") => void;
  hide: () => void;
  insert: (side: "left" | "right") => void;
  move: (dir: "left" | "right") => void;
  remove: () => void;
}

/** Columns whose cells can show long content on several lines. */
export const WRAPPABLE: ColumnType[] = ["text", "url", "email", "phone", "multi"];

const row = "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5 disabled:opacity-40 disabled:hover:bg-transparent";

/** Everything about one column, from its header. */
export function ColumnMenu({
  col,
  anchor,
  onClose,
  actions,
  canMove,
}: {
  col: ColumnDTO;
  anchor: HTMLElement;
  onClose: () => void;
  actions: ColumnMenuActions;
  canMove: { left: boolean; right: boolean };
}) {
  const [name, setName] = useState(col.name);
  const [typing, setTyping] = useState(false);
  const filesOn = useFeature("files");
  const run = (fn: () => unknown) => () => {
    void fn();
    onClose();
  };
  const saveName = () => name.trim() && name.trim() !== col.name && actions.rename(name.trim());

  return (
    <Floating anchor={anchor} onClose={() => (saveName(), onClose())} width={260}>
      <input
        autoFocus
        aria-label="Column name"
        value={name}
        maxLength={100}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (saveName(), onClose())}
        className="mb-1 h-8 w-full rounded-lg border border-border bg-surface px-2 text-sm font-medium outline-none focus:border-accent"
      />

      <button className={row} onClick={() => setTyping((t) => !t)} aria-expanded={typing}>
        {(() => {
          const Icon = TYPE_ICONS[col.type];
          return <Icon className="size-4 text-muted" />;
        })()}
        Type <span className="ml-auto text-muted">{COLUMN_TYPES[col.type].label}</span>
      </button>
      {typing && (
        <div className="mb-1 ml-2 border-l border-border pl-1">
          {COLUMN_TYPE_KEYS.filter((t) => t !== "files" || filesOn || t === col.type).map((t) => {
            const Icon = TYPE_ICONS[t];
            return (
              <button key={t} className={cn(row, t === col.type && "text-accent")} onClick={run(() => t !== col.type && actions.changeType(t))}>
                <Icon className="size-4" /> {COLUMN_TYPES[t].label}
              </button>
            );
          })}
          <p className="px-2 pb-1 text-xs text-muted">Values are converted where they make sense.</p>
        </div>
      )}

      {WRAPPABLE.includes(col.type) && (
        <label className={cn(row, "cursor-pointer")}>
          <WrapText className="size-4 text-muted" /> Wrap text
          <input
            type="checkbox"
            className="ml-auto size-4 accent-[var(--accent)]"
            checked={!!col.options.wrap}
            onChange={(e) => actions.setOptions({ ...col.options, wrap: e.target.checked || undefined })}
          />
        </label>
      )}
      {col.type === "number" && <NumberFormat options={col.options} onChange={actions.setOptions} />}
      {(col.type === "select" || col.type === "multi") && (
        <ChoicesEditor choices={col.options.choices ?? []} onChange={(choices) => actions.setOptions({ ...col.options, choices })} />
      )}

      <div className="my-1 border-t border-border" />
      <button className={row} onClick={run(() => actions.sort("asc"))}>
        <ArrowUpNarrowWide className="size-4 text-muted" /> Sort ascending
      </button>
      <button className={row} onClick={run(() => actions.sort("desc"))}>
        <ArrowDownWideNarrow className="size-4 text-muted" /> Sort descending
      </button>
      <button className={row} onClick={run(actions.hide)}>
        <EyeOff className="size-4 text-muted" /> Hide in this view
      </button>
      <div className="my-1 border-t border-border" />
      <button className={row} onClick={run(() => actions.insert("left"))}>
        <Plus className="size-4 text-muted" /> Insert left
      </button>
      <button className={row} onClick={run(() => actions.insert("right"))}>
        <Plus className="size-4 text-muted" /> Insert right
      </button>
      <button className={row} disabled={!canMove.left} onClick={run(() => actions.move("left"))}>
        <ArrowLeft className="size-4 text-muted" /> Move left
      </button>
      <button className={row} disabled={!canMove.right} onClick={run(() => actions.move("right"))}>
        <ArrowRight className="size-4 text-muted" /> Move right
      </button>
      <div className="my-1 border-t border-border" />
      <button className={cn(row, "text-danger")} onClick={run(async () => (await confirmDialog({ title: `Delete the column “${col.name}”?`, message: "Everything in it is removed for everyone.", confirmLabel: "Delete column", danger: true })) && actions.remove())}>
        <Trash2 className="size-4" /> Delete column
      </button>
      {AUTO_COLUMN_TYPES.includes(col.type) && <p className="px-2 pb-1 pt-0.5 text-xs text-muted">Filled in automatically by Zing Planner.</p>}
    </Floating>
  );
}

function NumberFormat({ options, onChange }: { options: ColumnOptions; onChange: (o: ColumnOptions) => void }) {
  const format = options.format ?? "plain";
  return (
    <div className="space-y-1.5 px-2 py-1.5">
      <label className="flex items-center justify-between gap-2 text-sm">
        Format
        <select
          value={format}
          onChange={(e) => onChange({ ...options, format: e.target.value as ColumnOptions["format"] })}
          className="h-7 rounded-md border border-border bg-surface px-1 text-sm"
        >
          <option value="plain">Number</option>
          <option value="currency">Currency</option>
          <option value="percent">Percent</option>
        </select>
      </label>
      {format === "currency" && (
        <label className="flex items-center justify-between gap-2 text-sm">
          Currency
          <select
            value={options.currency ?? "USD"}
            onChange={(e) => onChange({ ...options, currency: e.target.value })}
            className="h-7 rounded-md border border-border bg-surface px-1 text-sm"
          >
            {["IDR", "USD", "EUR", "SGD", "AUD", "GBP", "JPY", "MYR"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      <label className="flex items-center justify-between gap-2 text-sm">
        Decimals
        <select
          value={options.decimals ?? ""}
          onChange={(e) => onChange({ ...options, decimals: e.target.value === "" ? undefined : Number(e.target.value) })}
          className="h-7 rounded-md border border-border bg-surface px-1 text-sm"
        >
          <option value="">Auto</option>
          {[0, 1, 2, 3, 4].map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Options of a select or tags column: rename, recolour, remove (cells using it are cleared), add. */
export function ChoicesEditor({ choices, onChange }: { choices: Choice[]; onChange: (choices: Choice[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const label = draft.trim();
    if (!label || choices.some((c) => c.label.toLowerCase() === label.toLowerCase())) return;
    onChange([...choices, { id: crypto.randomUUID().replace(/-/g, "").slice(0, 16), label, color: CHOICE_COLORS[choices.length % CHOICE_COLORS.length] }]);
    setDraft("");
  };
  return (
    <div className="px-1 py-1">
      <p className="px-1 pb-1 text-xs font-medium text-muted">Options</p>
      {choices.map((c, i) => (
        <div key={c.id} className="flex items-center gap-1.5 py-0.5">
          <button
            aria-label={`Colour of ${c.label}`}
            title="Change colour"
            onClick={() => onChange(choices.map((x) => (x.id === c.id ? { ...x, color: CHOICE_COLORS[(CHOICE_COLORS.indexOf(x.color) + 1) % CHOICE_COLORS.length] } : x)))}
            className={cn("size-4 shrink-0 rounded-full", CHOICE_DOT[c.color])}
          />
          <input
            defaultValue={c.label}
            aria-label={`Option ${i + 1}`}
            maxLength={100}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== c.label && onChange(choices.map((x) => (x.id === c.id ? { ...x, label: e.target.value.trim() } : x)))}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-sm hover:border-border focus:border-accent focus:outline-none"
          />
          <button
            aria-label={`Remove ${c.label}`}
            onClick={async () => (await confirmDialog({ title: `Remove “${c.label}”?`, message: "Cells using it become empty.", confirmLabel: "Remove", danger: true })) && onChange(choices.filter((x) => x.id !== c.id))}
            className="rounded p-1 text-muted hover:text-danger"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
        onBlur={add}
        placeholder="Add an option…"
        className="mt-1 h-7 w-full rounded-md border border-dashed border-border bg-transparent px-2 text-sm focus:border-accent focus:outline-none"
      />
    </div>
  );
}
