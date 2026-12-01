"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Search, Square, Timer } from "lucide-react";
import { formatElapsed, useCurrentTimer, useNow, useStartTimer, useStopTimer } from "@/lib/time";
import { useTasks } from "@/lib/tasks";
import { cn } from "@/lib/cn";
import { useOpenTask } from "@/components/tasks/use-open-task";

function TaskPicker({ onPick, onClose }: { onPick: (taskId: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const { data: tasks = [] } = useTasks({ assigneeId: "me", status: "IN_PROGRESS,TODO", q: q || undefined });

  useEffect(() => {
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);

  // In-progress work first: that's usually what you're about to track.
  const sorted = [...tasks].sort((a, b) => Number(b.status === "IN_PROGRESS") - Number(a.status === "IN_PROGRESS")).slice(0, 8);

  return (
    <div ref={ref} className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-border bg-surface shadow-xl">
      <div className="flex items-center gap-2 border-b border-border px-2.5">
        <Search className="size-3.5 text-muted" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onClose()}
          placeholder="What are you working on?"
          className="h-9 min-w-0 flex-1 bg-transparent text-sm placeholder:text-muted focus:outline-none"
        />
      </div>
      <ul className="max-h-64 overflow-y-auto py-1">
        {sorted.map((t) => (
          <li key={t.id}>
            <button onClick={() => onPick(t.id)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-foreground/5">
              <span className="size-2 shrink-0 rounded-full" style={{ background: t.project?.color ?? "var(--border)" }} />
              <span className="truncate">{t.title}</span>
            </button>
          </li>
        ))}
        {!sorted.length && <li className="px-3 py-2 text-xs text-muted">No matching open tasks</li>}
      </ul>
      <button onClick={() => onPick(null)} className="w-full border-t border-border px-3 py-2 text-left text-xs text-muted hover:bg-foreground/5 hover:text-foreground">
        Start without a task
      </button>
    </div>
  );
}

/** Always-visible timer in the sidebar. */
export function TimerWidget() {
  const { data: running } = useCurrentTimer();
  const start = useStartTimer();
  const stop = useStopTimer();
  const { openTask } = useOpenTask();
  const [picking, setPicking] = useState(false);
  const now = useNow();
  const elapsed = running ? formatElapsed(now - new Date(running.startedAt).getTime()) : null;
  const label = running?.task?.title ?? running?.note ?? "No task";

  if (!running) {
    return (
      <div className="relative mb-4">
        <button
          onClick={() => setPicking((p) => !p)}
          className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-sm text-muted transition-colors hover:bg-foreground/5 hover:text-foreground"
        >
          <Play className="size-4" /> Start timer
        </button>
        {picking && (
          <TaskPicker
            onClose={() => setPicking(false)}
            onPick={(taskId) => {
              setPicking(false);
              start.mutate({ taskId });
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
        <div className="flex items-center gap-2">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
          <button
            onClick={() => running.taskId && openTask(running.taskId)}
            className={cn("min-w-0 flex-1 truncate text-left text-sm", running.taskId ? "hover:underline" : "cursor-default text-muted")}
            title={label}
          >
            {label}
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between">
          <span className="font-mono text-lg font-semibold tabular-nums">{elapsed}</span>
          <button
            onClick={() => stop.mutate()}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-foreground/10 px-2 text-xs font-medium hover:bg-foreground/15"
            aria-label="Stop timer"
          >
            <Square className="size-3" fill="currentColor" /> Stop
          </button>
        </div>
    </div>
  );
}

/** Mounted once outside the sidebar: tab title for everyone, plus a floating pill on small screens (and on desktop while the sidebar is collapsed). */
export function TimerPill({ onDesktop }: { onDesktop?: boolean }) {
  const { data: running } = useCurrentTimer();
  const stop = useStopTimer();
  const now = useNow();
  const elapsed = running ? formatElapsed(now - new Date(running.startedAt).getTime()) : null;
  const label = running?.task?.title ?? running?.note ?? "No task";

  useEffect(() => {
    document.title = elapsed ? `${elapsed} · ${label}` : "Zing Planner";
  }, [elapsed, label]);
  useEffect(() => () => void (document.title = "Zing Planner"), []);

  if (!running) return null;
  return (
    <div
      className={cn(
        "fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-emerald-500/30 bg-surface px-4 py-2 shadow-lg",
        !onDesktop && "md:hidden",
      )}
    >
      <Timer className="size-4 text-emerald-500" />
      <span className="max-w-40 truncate text-sm">{label}</span>
      <span className="font-mono text-sm font-semibold tabular-nums">{elapsed}</span>
      <button onClick={() => stop.mutate()} aria-label="Stop timer" className="rounded-full bg-foreground/10 p-1.5">
        <Square className="size-3" fill="currentColor" />
      </button>
    </div>
  );
}
