"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AtSign, Calendar, Check, CheckSquare, CircleChevronDown, Clock, Hash, Link2, Paperclip, Phone, Plus, Tags, Type, User, UserRound } from "lucide-react";
import { CHOICE_COLORS, type CellValue, type Choice, type ColumnDTO, type ColumnType, type FileRef, type RowDTO } from "@orbit/shared";
import { cellText, cellValue, formatNumber, isEmptyValue } from "@/lib/table-query";
import { parseDate, parseNumber } from "@/lib/table-csv";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui";
import { Chip, CHOICE_DOT, Floating } from "./floating";
import { FilesCell } from "./files";

export type Directory = Map<string, { name: string; email: string; avatarColor: string }>;

export const TYPE_ICONS: Record<ColumnType, React.ComponentType<{ className?: string }>> = {
  text: Type,
  number: Hash,
  date: Calendar,
  select: CircleChevronDown,
  multi: Tags,
  checkbox: CheckSquare,
  url: Link2,
  email: AtSign,
  phone: Phone,
  person: User,
  files: Paperclip,
  created_by: UserRound,
  last_edited: Clock,
};

/** Types whose editor is a list to pick from, rather than typing in the cell. */
export const PICKER_TYPES: ColumnType[] = ["select", "multi", "person"];

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const href = (col: ColumnDTO, v: string) =>
  col.type === "url" ? (/^https?:\/\//i.test(v) ? v : `https://${v}`) : col.type === "email" ? `mailto:${v}` : `tel:${v.replace(/\s/g, "")}`;

/** How a cell looks when not being edited. */
export function CellView({ col, row, people, wrap }: { col: ColumnDTO; row: RowDTO; people: Directory; wrap?: boolean }) {
  const value = cellValue(col, row);
  if (isEmptyValue(value) && col.type !== "checkbox") return null;
  const clip = wrap ? "whitespace-pre-wrap break-words" : "truncate";
  switch (col.type) {
    case "number":
      return <span className="block truncate text-right tabular-nums">{formatNumber(col, value as number)}</span>;
    case "date":
      return <span className="truncate">{dateLabel(value as string)}</span>;
    case "checkbox":
      return (
        <span
          className={cn("flex size-4 items-center justify-center rounded border", value ? "border-accent bg-accent text-accent-foreground" : "border-border")}
          aria-label={value ? "Checked" : "Not checked"}
        >
          {value === true && <Check className="size-3" strokeWidth={3} />}
        </span>
      );
    case "select": {
      const c = col.options.choices?.find((x) => x.id === value);
      return c ? <Chip label={c.label} color={c.color} /> : null;
    }
    case "multi": {
      const chosen = (value as string[]).map((id) => col.options.choices?.find((c) => c.id === id)).filter((c): c is Choice => !!c);
      return (
        <span className={cn("flex gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
          {chosen.map((c) => (
            <Chip key={c.id} label={c.label} color={c.color} className="shrink-0" />
          ))}
        </span>
      );
    }
    case "person":
    case "created_by": {
      const p = people.get(value as string);
      return p ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <Avatar name={p.name} color={p.avatarColor} size={20} />
          <span className="truncate">{p.name}</span>
        </span>
      ) : null;
    }
    case "files":
      return <FilesCell files={value as FileRef[]} />;
    case "last_edited":
      return <span className="truncate text-muted">{cellText(col, value, people)}</span>;
    case "url":
    case "email":
    case "phone":
      return (
        <a
          href={href(col, value as string)}
          target={col.type === "url" ? "_blank" : undefined}
          rel="noopener noreferrer"
          className={cn("text-accent hover:underline", clip)}
          onClick={(e) => e.stopPropagation()}
        >
          {value as string}
        </a>
      );
    default:
      // Not wrapped: hovering shows the whole text.
      return (
        <span className={clip} title={wrap ? undefined : (value as string)}>
          {value as string}
        </span>
      );
  }
}

/** Typing in a cell: text, number, link, email, phone and date. Enter/Tab save, Escape cancels. */
export function InlineEditor({
  col,
  initial,
  seed,
  onCommit,
  onCancel,
}: {
  col: ColumnDTO;
  initial: CellValue;
  /** The key that started editing replaces the old text, like a spreadsheet. */
  seed?: string;
  onCommit: (value: CellValue, move: "down" | "right" | "left" | null) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(seed ?? (initial === null || initial === undefined ? "" : String(initial)));
  // Enter/Tab save and close; the blur that follows must not save a second time.
  const done = useRef(false);
  const finish = (value: CellValue, move: "down" | "right" | "left" | null) => {
    if (done.current) return;
    done.current = true;
    onCommit(value, move);
  };
  const toValue = (): CellValue => {
    const t = text.trim();
    if (!t) return null;
    if (col.type === "number") return parseNumber(t);
    if (col.type === "date") return parseDate(t);
    return col.type === "text" ? text : t;
  };
  if (col.type === "text") return <TextEditor text={text} setText={setText} selectAll={seed === undefined} onSave={(move) => finish(toValue(), move)} onCancel={() => ((done.current = true), onCancel())} />;
  return (
    <input
      autoFocus
      type={col.type === "date" ? "date" : col.type === "number" ? "text" : col.type === "email" ? "email" : "text"}
      inputMode={col.type === "number" ? "decimal" : undefined}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => seed === undefined && e.target.select()}
      onBlur={() => finish(toValue(), null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(toValue(), "down");
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish(toValue(), e.shiftKey ? "left" : "right");
        } else if (e.key === "Escape") {
          e.preventDefault();
          done.current = true;
          onCancel();
        }
      }}
      className={cn("h-full w-full bg-surface px-2 text-sm outline-none ring-2 ring-accent ring-inset", col.type === "number" && "text-right tabular-nums")}
    />
  );
}

/**
 * Text cells: a box over the cell that grows with the text (down to a limit, then scrolls), so long
 * text can be read and edited in full. Enter saves; Shift+Enter or Alt+Enter starts a new line.
 */
function TextEditor({
  text,
  setText,
  selectAll,
  onSave,
  onCancel,
}: {
  text: string;
  setText: (t: string) => void;
  selectAll: boolean;
  onSave: (move: "down" | "right" | "left" | null) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);
  return (
    <textarea
      ref={ref}
      autoFocus
      rows={1}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => (selectAll ? e.target.select() : e.target.setSelectionRange(e.target.value.length, e.target.value.length))}
      onBlur={() => onSave(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && (e.shiftKey || e.altKey)) {
          // A new line (Alt+Enter as in Excel; Option+Enter types nothing on a Mac, so add it here).
          e.preventDefault();
          const el = e.currentTarget;
          const at = el.selectionStart;
          setText(el.value.slice(0, at) + "\n" + el.value.slice(el.selectionEnd));
          requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
        } else if (e.key === "Enter") {
          e.preventDefault();
          onSave("down");
        } else if (e.key === "Tab") {
          e.preventDefault();
          onSave(e.shiftKey ? "left" : "right");
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      aria-label="Cell text"
      className="absolute left-0 top-0 z-[15] block max-h-[60vh] min-h-full w-full min-w-[260px] resize-none overflow-auto whitespace-pre-wrap break-words bg-surface px-2 py-[7px] text-sm leading-5 shadow-lg outline-none ring-2 ring-accent ring-inset"
    />
  );
}

/** Picking options or tags (and making new ones), or a person. */
export function Picker({
  col,
  value,
  anchor,
  people,
  onChange,
  onAddChoice,
  onClose,
}: {
  col: ColumnDTO;
  value: CellValue;
  anchor: HTMLElement | null;
  people: Directory;
  onChange: (value: CellValue) => void;
  onAddChoice: (choice: Choice) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const multi = col.type === "multi";
  const selected = new Set(Array.isArray(value) ? (value as string[]) : value ? [String(value)] : []);
  const options = useMemo(() => {
    if (col.type === "person") return [...people].map(([id, p]) => ({ id, label: p.name, color: null as string | null, avatar: p.avatarColor }));
    return (col.options.choices ?? []).map((c) => ({ id: c.id, label: c.label, color: c.color as string | null, avatar: null as string | null }));
  }, [col, people]);
  const needle = q.trim().toLowerCase();
  const shown = options.filter((o) => o.label.toLowerCase().includes(needle));
  const canCreate = col.type !== "person" && needle && !options.some((o) => o.label.toLowerCase() === needle);

  const pick = (id: string) => {
    if (multi) {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      onChange([...next]);
    } else {
      onChange(selected.has(id) ? null : id);
      onClose();
    }
  };
  const create = () => {
    const choice: Choice = {
      id: crypto.randomUUID().replace(/-/g, "").slice(0, 16),
      label: q.trim().slice(0, 100),
      color: CHOICE_COLORS[(col.options.choices?.length ?? 0) % CHOICE_COLORS.length],
    };
    onAddChoice(choice);
    pick(choice.id);
    setQ("");
  };

  return (
    <Floating anchor={anchor} onClose={onClose} width={240}>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (shown[0] && !canCreate) pick(shown[0].id);
            else if (canCreate) create();
          }
        }}
        placeholder={col.type === "person" ? "Find someone…" : "Find or create an option…"}
        className="mb-1 h-8 w-full rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-accent"
      />
      <div role="listbox" aria-multiselectable={multi}>
        {shown.map((o) => (
          <button
            key={o.id}
            role="option"
            aria-selected={selected.has(o.id)}
            onClick={() => pick(o.id)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5"
          >
            {o.avatar ? <Avatar name={o.label} color={o.avatar} size={20} /> : <Chip label={o.label} color={o.color} />}
            {o.avatar && <span className="truncate">{o.label}</span>}
            {selected.has(o.id) && <Check className="ml-auto size-4 text-accent" />}
          </button>
        ))}
        {canCreate && (
          <button onClick={create} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted hover:bg-foreground/5 hover:text-foreground">
            <Plus className="size-4" /> Create <Chip label={q.trim()} color={CHOICE_COLORS[(col.options.choices?.length ?? 0) % CHOICE_COLORS.length]} />
          </button>
        )}
        {!shown.length && !canCreate && <p className="px-2 py-3 text-center text-xs text-muted">{col.type === "person" ? "Nobody matches" : "Type to create the first option"}</p>}
      </div>
    </Floating>
  );
}

export { CHOICE_DOT };
