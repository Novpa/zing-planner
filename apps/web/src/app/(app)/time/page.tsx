"use client";

import { useMemo, useState } from "react";
import { addDays, addWeeks, format, isSameDay, isToday, startOfWeek } from "date-fns";
import { CalendarCheck2, ChevronLeft, ChevronRight, Pencil, PenLine, Timer, Trash2 } from "lucide-react";
import type { TimeEntryDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { useUrlState } from "@/lib/use-url-state";
import { formatMinutes } from "@/lib/quick-add";
import { entryMinutesWithin, useDeleteTimeEntry, useNow, useTimeEntries, useUpdateTimeEntry } from "@/lib/time";
import { cn } from "@/lib/cn";
import { Button, EmptyState } from "@/components/ui";
import { useOpenTask } from "@/components/tasks/use-open-task";
import { TimeEntriesSkeleton } from "@/components/skeletons";

const SOURCE_ICON = { TIMER: Timer, CALENDAR: CalendarCheck2, MANUAL: PenLine } as const;
const SOURCE_LABEL = { TIMER: "Timer", CALENDAR: "From calendar", MANUAL: "Manual" } as const;

/** Replace the time-of-day of `base` with "HH:mm". */
function withTime(base: Date, hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d;
}

function EntryRow({ entry, editable, now }: { entry: TimeEntryDTO; editable: boolean; now: number }) {
  const update = useUpdateTimeEntry();
  const remove = useDeleteTimeEntry();
  const { openTask } = useOpenTask();
  const [editing, setEditing] = useState(false);
  const start = new Date(entry.startedAt);
  const end = entry.endedAt ? new Date(entry.endedAt) : null;
  const [from, setFrom] = useState(format(start, "HH:mm"));
  const [to, setTo] = useState(end ? format(end, "HH:mm") : "");
  const Icon = SOURCE_ICON[entry.source];
  const minutes = Math.max(0, ((end?.getTime() ?? now) - start.getTime()) / 60_000);

  function save() {
    const startedAt = withTime(start, from);
    let endedAt = end && to ? withTime(start, to) : undefined;
    if (endedAt && endedAt <= startedAt) endedAt = addDays(endedAt, 1); // crossed midnight
    update.mutate({ id: entry.id, patch: { startedAt, ...(endedAt && { endedAt }) } }, { onSuccess: () => setEditing(false) });
  }

  return (
    <li className="group flex flex-wrap items-center gap-3 px-4 py-2.5">
      <span className="size-2 shrink-0 rounded-full" style={{ background: entry.task?.project?.color ?? "var(--border)" }} />
      <div className="min-w-0 flex-1">
        {entry.task ? (
          <button onClick={() => openTask(entry.task!.id)} className="truncate text-left text-sm hover:underline">
            {entry.task.title}
          </button>
        ) : (
          <p className="truncate text-sm text-muted">{entry.note || "No task"}</p>
        )}
        {entry.task?.project && <p className="text-xs text-muted">{entry.task.project.name}</p>}
      </div>

      <Icon className="size-3.5 text-muted" aria-label={SOURCE_LABEL[entry.source]} />
      {editing ? (
        <div className="flex items-center gap-1 text-sm">
          <input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className="h-7 rounded border border-border bg-surface px-1" />
          {end && (
            <>
              –<input type="time" value={to} onChange={(e) => setTo(e.target.value)} className="h-7 rounded border border-border bg-surface px-1" />
            </>
          )}
          <Button className="h-7 px-2 text-xs" onClick={save} disabled={update.isPending}>
            Save
          </Button>
          <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditing(false)}>
            Cancel
          </Button>
          {update.error && <span className="text-xs text-danger">{update.error.message}</span>}
        </div>
      ) : (
        <span className="w-32 text-right text-sm tabular-nums text-muted">
          {format(start, "h:mm a")} – {end ? format(end, "h:mm a") : <span className="text-emerald-500">now</span>}
        </span>
      )}
      <span className={cn("w-16 text-right text-sm font-medium tabular-nums", !end && "text-emerald-500")}>{formatMinutes(Math.floor(minutes))}</span>
      {editable && !editing && (
        <div className="flex opacity-0 transition-opacity group-hover:opacity-100">
          <button onClick={() => setEditing(true)} className="rounded p-1 text-muted hover:text-foreground" aria-label="Edit times">
            <Pencil className="size-3.5" />
          </button>
          {end && (
            <button onClick={() => remove.mutate(entry.id)} className="rounded p-1 text-muted hover:text-danger" aria-label="Delete entry">
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export default function TimePage() {
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const [userId, setUserId] = useUrlState<string>("user", "");
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const weekEnd = addDays(weekStart, 7);
  const now = useNow(30_000);
  const viewingOther = !!userId && userId !== me?.id;
  const canViewTeam = me?.role === "ADMIN" || me?.role === "MANAGER";

  const { data: entries = [], isLoading } = useTimeEntries(
    useMemo(
      () => ({ from: weekStart.toISOString(), to: addDays(weekStart, 7).toISOString(), userId: viewingOther ? userId : undefined }),
      [weekStart, userId, viewingOther],
    ),
  );

  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const day = addDays(weekStart, i);
        const next = addDays(day, 1);
        const dayEntries = entries.filter((e) => isSameDay(new Date(e.startedAt), day));
        const minutes = entries.reduce((m, e) => m + entryMinutesWithin(e, day, next, now), 0);
        return { day, entries: dayEntries, minutes };
      }),
    [entries, weekStart, now],
  );
  const weekTotal = days.reduce((m, d) => m + d.minutes, 0);
  const maxDay = Math.max(60, ...days.map((d) => d.minutes));

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Time</h1>
        <Button variant="outline" className="h-8" onClick={() => setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))}>
          This week
        </Button>
        <Button variant="ghost" className="h-8 px-2" aria-label="Previous week" onClick={() => setWeekStart((w) => addWeeks(w, -1))}>
          <ChevronLeft className="size-4" />
        </Button>
        <Button variant="ghost" className="h-8 px-2" aria-label="Next week" onClick={() => setWeekStart((w) => addWeeks(w, 1))}>
          <ChevronRight className="size-4" />
        </Button>
        <span className="text-sm font-medium">
          {format(weekStart, "MMM d")} – {format(addDays(weekEnd, -1), "MMM d, yyyy")}
        </span>
        {canViewTeam && (
          <select
            value={userId || me?.id || ""}
            onChange={(e) => setUserId(e.target.value === me?.id ? "" : e.target.value)}
            className="ml-auto h-8 rounded-lg border border-border bg-surface px-2 text-sm"
            aria-label="Whose time"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.id === me?.id ? "My time" : u.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Week at a glance */}
      <div className="mb-6 rounded-xl border border-border bg-surface p-4">
        <div className="mb-3 flex items-baseline justify-between">
          <span className="text-sm text-muted">Week total</span>
          <span className="text-2xl font-semibold tabular-nums">{formatMinutes(Math.floor(weekTotal))}</span>
        </div>
        <div className="grid grid-cols-7 gap-2">
          {days.map(({ day, minutes }) => (
            <div key={day.toISOString()} className="flex flex-col items-center gap-1.5">
              <div className="flex h-20 w-full items-end justify-center rounded-md bg-foreground/[0.03]">
                <div
                  className={cn("w-3/5 rounded-t-md transition-all", isToday(day) ? "bg-accent" : "bg-accent/40")}
                  style={{ height: `${(minutes / maxDay) * 100}%` }}
                  title={formatMinutes(Math.floor(minutes))}
                />
              </div>
              <span className={cn("text-xs", isToday(day) ? "font-medium text-accent" : "text-muted")}>{format(day, "EEE")}</span>
              <span className="text-xs tabular-nums">{minutes ? formatMinutes(Math.floor(minutes)) : "–"}</span>
            </div>
          ))}
        </div>
      </div>

      {isLoading ? (
        <TimeEntriesSkeleton />
      ) : !entries.length ? (
        <EmptyState icon={<Timer className="size-8" />} title="No time tracked this week">
          Start a timer from the sidebar or any task, or log a finished calendar block from the Today page.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {[...days].reverse().map(({ day, entries: list, minutes }) =>
            list.length ? (
              <section key={day.toISOString()}>
                <h2 className="mb-1.5 flex items-baseline justify-between px-1 text-sm font-medium">
                  <span>{isToday(day) ? "Today" : format(day, "EEEE, MMM d")}</span>
                  <span className="tabular-nums text-muted">{formatMinutes(Math.floor(minutes))}</span>
                </h2>
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                  {list.map((e) => (
                    <EntryRow key={e.id} entry={e} editable={!viewingOther} now={now} />
                  ))}
                </ul>
              </section>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
