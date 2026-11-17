"use client";

import { Play, Square } from "lucide-react";
import { formatElapsed, useCurrentTimer, useNow, useStartTimer, useStopTimer } from "@/lib/time";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/company";

/** Nothing at all when the company has time tracking off. */
export function TaskTimerButton(props: { taskId: string; className?: string }) {
  return useFeature("time") ? <TaskTimerButtonInner {...props} /> : null;
}

/** Play/stop for one task. Shows the live elapsed time while that task is being tracked. */
function TaskTimerButtonInner({ taskId, className }: { taskId: string; className?: string }) {
  const { data: running } = useCurrentTimer();
  const start = useStartTimer();
  const stop = useStopTimer();
  const active = running?.taskId === taskId;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (active) stop.mutate();
        else start.mutate({ taskId });
      }}
      aria-label={active ? "Stop timer" : "Start timer"}
      title={active ? "Stop timer" : "Start timer"}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs transition-all",
        active
          ? "bg-emerald-500/15 font-medium text-emerald-600 dark:text-emerald-400"
          : "text-muted opacity-0 hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100",
        className,
      )}
    >
      {active ? (
        <>
          <Square className="size-3" fill="currentColor" />
          <Elapsed since={running.startedAt} />
        </>
      ) : (
        <Play className="size-3.5" fill="currentColor" />
      )}
    </button>
  );
}

function Elapsed({ since }: { since: string }) {
  const now = useNow();
  return <span className="font-mono tabular-nums">{formatElapsed(now - new Date(since).getTime())}</span>;
}
