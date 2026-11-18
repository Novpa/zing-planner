"use client";

import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";
import { FileText, Plus, Table2 } from "lucide-react";
import { listProgress, noteTitle, tableName, type ListSummaryDTO, type NoteSummaryDTO, type TableSummaryDTO } from "@orbit/shared";
import { cn } from "@/lib/cn";
import { ItemIcon, ProgressRing } from "./ui";

/** A list as a colorful tile: icon, name, progress and what's left. */
export function ListCard({ list }: { list: ListSummaryDTO }) {
  const progress = listProgress(list);
  const total = list.openCount + list.doneCount;
  return (
    <Link
      href={`/lists/${list.id}`}
      className="group relative flex min-h-28 flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface p-4 transition-all hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-accent"
      style={{ background: `linear-gradient(135deg, ${list.color}22, transparent 60%)` }}
    >
      <span className="absolute inset-x-0 top-0 h-1" style={{ background: list.color }} aria-hidden />
      <div className="flex items-start gap-2.5">
        <ItemIcon emoji={list.emoji} color={list.color} size="lg" />
        <p className="min-w-0 flex-1 font-semibold leading-tight">{list.name}</p>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-muted">
        <ProgressRing value={progress} size={22} stroke={3} color={list.color} />
        {total === 0 ? (
          <span>Empty, add a task</span>
        ) : list.openCount === 0 ? (
          <span className="font-medium text-good">All done 🎉</span>
        ) : (
          <span>
            <span className="font-medium text-foreground">{list.openCount}</span> to do · {list.doneCount} done
          </span>
        )}
      </div>
    </Link>
  );
}

/** A note as a page-like tile: icon, title, how many sub-pages, when it last changed. */
export function NoteCard({ note, subpages }: { note: NoteSummaryDTO; subpages: number }) {
  return (
    <Link
      href={`/notes/${note.id}`}
      className="group relative flex min-h-28 flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface p-4 transition-all hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-accent"
    >
      {note.color && <span className="absolute inset-x-0 top-0 h-8 opacity-80" style={{ background: `linear-gradient(135deg, ${note.color}, ${note.color}55)` }} aria-hidden />}
      <div className={cn("flex items-start gap-2.5", note.color && "mt-4")}>
        {note.emoji ? <span className="text-3xl leading-none">{note.emoji}</span> : <FileText className="size-7 shrink-0 text-muted" />}
        <p className={cn("min-w-0 flex-1 font-semibold leading-tight", !note.title.trim() && "italic text-muted")}>{noteTitle(note)}</p>
      </div>
      <p className="mt-3 text-xs text-muted">
        {subpages > 0 && `${subpages} sub-page${subpages === 1 ? "" : "s"} · `}Edited {formatDistanceToNowStrict(new Date(note.updatedAt), { addSuffix: true })}
      </p>
    </Link>
  );
}

export function TableCard({ table }: { table: TableSummaryDTO }) {
  return (
    <Link
      href={`/tables/${table.id}`}
      className="group relative flex min-h-28 flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface p-4 transition-all hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-accent"
    >
      <div className="flex items-start gap-2.5">
        {table.emoji ? <span className="text-3xl leading-none">{table.emoji}</span> : <Table2 className="size-7 shrink-0 text-muted" />}
        <p className={cn("min-w-0 flex-1 font-semibold leading-tight", !table.name.trim() && "italic text-muted")}>{tableName(table)}</p>
      </div>
      <p className="mt-3 text-xs text-muted">Table · edited {formatDistanceToNowStrict(new Date(table.updatedAt), { addSuffix: true })}</p>
    </Link>
  );
}

export function NewCard({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      onClick={onClick}
      className={cn("flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-sm text-muted transition-colors hover:border-accent hover:text-accent", className)}
    >
      <Plus className="size-5" /> {label}
    </button>
  );
}
