"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { listProgress, type ListSummaryDTO } from "@orbit/shared";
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
