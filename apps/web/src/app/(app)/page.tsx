"use client";

import { useMemo, useRef, useState } from "react";
import { addDays, startOfDay } from "date-fns";
import { AlertCircle, CalendarClock, CheckCircle2, Clock, Timer } from "lucide-react";
import type { TaskDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useEvents } from "@/lib/events";
import { useTasks } from "@/lib/tasks";
import { entryMinutesWithin, useNow, useTimeEntries } from "@/lib/time";
import { formatMinutes } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { useHydrated } from "@/lib/use-hydrated";
import { EmptyState } from "@/components/ui";
import { OrbitCalendar, useCalendarActions, useTaskDraggable } from "@/components/calendar";
import { QuickAddInput } from "@/components/tasks/quick-add";
import { TaskRow } from "@/components/tasks/task-row";
import { isOverdue } from "@/components/tasks/due-label";
import { TimeSuggestionsCard } from "@/components/time/suggestions-card";
import { ViewOptions } from "@/components/calendar/view-options";
import { useGoogleSyncOnView } from "@/lib/integrations";
import { TaskListSkeleton } from "@/components/skeletons";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Clock; label: string; value: string; tone?: "danger" | "success" }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-3 py-2.5">
      <Icon className={cn("size-4 text-muted", tone === "danger" && "text-danger", tone === "success" && "text-emerald-500")} />
      <div>
        <p className="text-base font-semibold leading-tight">{value}</p>
        <p className="text-xs text-muted">{label}</p>
      </div>
    </div>
  );
}

function Section({ title, tasks, tone }: { title: string; tasks: TaskDTO[]; tone?: "danger" }) {
  if (!tasks.length) return null;
  return (
    <section>
      <h2 className={cn("mb-1.5 px-1 text-sm font-medium", tone === "danger" && "text-danger")}>
        {title} <span className="font-normal text-muted">{tasks.length}</span>
      </h2>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} />
        ))}
      </div>
    </section>
  );
}

export default function TodayPage() {
  const { data: me } = useMe();
  const [now] = useState(() => new Date());
  const hydrated = useHydrated();
  const today = useMemo(() => startOfDay(now), [now]);
  const tomorrow = useMemo(() => addDays(today, 1), [today]);
  const listRef = useRef<HTMLDivElement>(null);

  // Everything due up to the end of today (incl. overdue and done-today), plus in-progress work without a due date.
  const { data: dueTasks = [], isLoading } = useTasks({
    assigneeId: "me",
    status: "TODO,IN_PROGRESS,DONE",
    dueTo: tomorrow.toISOString(),
  });
  const { data: inProgress = [] } = useTasks({ assigneeId: "me", status: "IN_PROGRESS" });
  const { data: events = [] } = useEvents(useMemo(() => ({ from: today, to: tomorrow }), [today, tomorrow]));
  const { handlers, dialog } = useCalendarActions();
  useGoogleSyncOnView();
  const { data: todayEntries = [] } = useTimeEntries(
    useMemo(() => ({ from: today.toISOString(), to: tomorrow.toISOString() }), [today, tomorrow]),
  );
  const tick = useNow(30_000); // keep "tracked" moving while a timer runs
  const trackedMin = todayEntries.reduce((m, e) => m + entryMinutesWithin(e, today, tomorrow, tick), 0);
  useTaskDraggable(listRef, !isLoading);

  const sections = useMemo(() => {
    const overdue = dueTasks.filter((t) => isOverdue(t, now) && new Date(t.dueAt!) < today);
    const todayTasks = dueTasks.filter((t) => new Date(t.dueAt!) >= today && t.status !== "DONE");
    const doneToday = dueTasks.filter((t) => t.status === "DONE" && t.completedAt && new Date(t.completedAt) >= today);
    const shown = new Set([...overdue, ...todayTasks].map((t) => t.id));
    const ongoing = inProgress.filter((t) => !shown.has(t.id));
    return { overdue, todayTasks, doneToday, ongoing };
  }, [dueTasks, inProgress, now, today]);

  const plannedMin = events
    .filter((e) => !e.allDay)
    .reduce((sum, e) => sum + (new Date(e.endAt).getTime() - new Date(e.startAt).getTime()) / 60_000, 0);
  const openCount = sections.overdue.length + sections.todayTasks.length + sections.ongoing.length;

  return (
    <div className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0">
        {/* Date and greeting use this device's clock and language, which the server doesn't know: shown once hydrated. */}
        <p className={cn("text-sm text-muted", !hydrated && "invisible")}>{hydrated ? now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) : "Today"}</p>
        <h1 className={cn("mb-5 text-2xl font-semibold", !hydrated && "invisible")}>
          {hydrated ? greeting(now.getHours()) : "Hello"}
          {me ? `, ${me.name.split(" ")[0]}` : ""}
        </h1>

        <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat icon={CalendarClock} label="Open today" value={String(openCount)} />
          <Stat icon={AlertCircle} label="Overdue" value={String(sections.overdue.length)} tone={sections.overdue.length ? "danger" : undefined} />
          <Stat icon={Clock} label="Planned" value={plannedMin ? formatMinutes(Math.round(plannedMin)) : "0h"} />
          <Stat icon={Timer} label="Tracked" value={formatMinutes(Math.floor(trackedMin)) || "0m"} tone={trackedMin ? "success" : undefined} />
        </div>

        <TimeSuggestionsCard />

        <QuickAddInput className="mb-5" defaults={{ dueAt: today, dueHasTime: false }} placeholder="Add a task for today…" />

        <div ref={listRef} className="space-y-5">
          {isLoading ? (
            <TaskListSkeleton groups={1} />
          ) : openCount === 0 ? (
            <EmptyState icon={<CheckCircle2 className="size-8" />} title="You're all clear for today">
              Add something above, or pull work in from your task list.
            </EmptyState>
          ) : (
            <>
              <Section title="Overdue" tasks={sections.overdue} tone="danger" />
              <Section title="Today" tasks={sections.todayTasks} />
              <Section title="In progress" tasks={sections.ongoing} />
            </>
          )}
          {sections.doneToday.length > 0 && <Section title="Done today" tasks={sections.doneToday} />}
        </div>
        {openCount > 0 && <p className="mt-3 px-1 text-xs text-muted">Tip: drag a task onto your schedule to block time for it.</p>}
      </div>

      <aside className="lg:sticky lg:top-6 lg:h-[calc(100vh-3rem)]">
        <div className="flex h-[600px] flex-col rounded-xl border border-border bg-surface lg:h-full">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <h2 className="text-sm font-medium">Schedule</h2>
            <span className="ml-auto mr-2 text-xs text-muted">{events.length ? `${events.length} blocks` : "Nothing planned"}</span>
            <ViewOptions />
          </div>
          <div className="min-h-0 flex-1">
            <OrbitCalendar view="timeGridDay" date={today} events={events} {...handlers} />
          </div>
        </div>
      </aside>
      {dialog}
    </div>
  );
}
