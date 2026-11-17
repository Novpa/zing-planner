"use client";

import { format } from "date-fns";
import { CalendarCheck2, Play, Square, Timer, X } from "lucide-react";
import type { TaskDetailDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { formatMinutes } from "@/lib/quick-add";
import { useCurrentTimer, useDeleteTimeEntry, useStartTimer, useStopTimer, useTimeEntries } from "@/lib/time";
import { cn } from "@/lib/cn";
import { Avatar, Button } from "@/components/ui";
import { useFeature } from "@/lib/company";

/** Nothing at all when the company has time tracking off. */
export function TaskTimeSection(props: { task: TaskDetailDTO }) {
  return useFeature("time") ? <TaskTimeSectionInner {...props} /> : null;
}

function TaskTimeSectionInner({ task }: { task: TaskDetailDTO }) {
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const { data: running } = useCurrentTimer();
  const { data: entries = [] } = useTimeEntries({ taskId: task.id });
  const start = useStartTimer();
  const stop = useStopTimer();
  const remove = useDeleteTimeEntry();
  const active = running?.taskId === task.id;
  const pct = task.estimateMin ? Math.min(100, (task.trackedMin / task.estimateMin) * 100) : 0;
  const over = !!task.estimateMin && task.trackedMin > task.estimateMin;

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-medium">Time</h3>
        <Button
          variant={active ? "outline" : "ghost"}
          className={cn("h-7 px-2 text-xs", active && "border-emerald-500/40 text-emerald-600 dark:text-emerald-400")}
          onClick={() => (active ? stop.mutate() : start.mutate({ taskId: task.id }))}
        >
          {active ? <Square className="size-3" fill="currentColor" /> : <Play className="size-3" fill="currentColor" />}
          {active ? "Stop timer" : "Start timer"}
        </Button>
      </div>

      <p className="text-sm">
        <span className="font-semibold">{formatMinutes(task.trackedMin)}</span>
        <span className="text-muted"> tracked{task.estimateMin ? ` of ${formatMinutes(task.estimateMin)} estimated` : ""}</span>
      </p>
      {task.estimateMin && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-border">
          <div className={cn("h-full rounded-full transition-all", over ? "bg-orange-500" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
        </div>
      )}

      {entries.length > 0 && (
        <ul className="mt-3 space-y-0.5">
          {entries.slice(0, 8).map((e) => {
            const user = users.find((u) => u.id === e.userId);
            return (
              <li key={e.id} className="group flex items-center gap-2 rounded-md px-1 py-1 text-xs">
                {user && <Avatar name={user.name} color={user.avatarColor} size={18} />}
                <span className="text-muted">
                  {format(new Date(e.startedAt), "MMM d, h:mm a")}
                  {e.source === "CALENDAR" && <CalendarCheck2 className="ml-1 inline size-3" aria-label="From calendar" />}
                </span>
                <span className="ml-auto font-medium tabular-nums">
                  {e.endedAt ? formatMinutes(Math.max(1, e.durationMin ?? 0)) : <Timer className="inline size-3.5 text-emerald-500" />}
                </span>
                {e.userId === me?.id && e.endedAt && (
                  <button
                    onClick={() => remove.mutate(e.id)}
                    className="rounded p-0.5 text-muted opacity-0 hover:text-danger group-hover:opacity-100"
                    aria-label="Delete entry"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
