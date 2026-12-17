"use client";

import { useMemo, useRef, useState } from "react";
import { addDays, addMonths, addWeeks } from "date-fns";
import { CalendarPlus, ChevronLeft, ChevronRight, GripVertical, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useMe } from "@/lib/auth";
import { useEvents, type EventRange } from "@/lib/events";
import { useTasks } from "@/lib/tasks";
import { useUsers } from "@/lib/users";
import { useUrlState } from "@/lib/use-url-state";
import { useMediaQuery } from "@/lib/use-media-query";
import { formatMinutes } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";
import { ZingCalendar, useCalendarActions, useTaskDraggable, type CalendarView } from "@/components/calendar";
import { ViewOptions } from "@/components/calendar/view-options";
import { ZoomControl } from "@/components/calendar/zoom-control";
import { useGoogleSyncOnView } from "@/lib/integrations";
import { PriorityFlag } from "@/components/tasks/meta";
import { UnscheduledSheet } from "@/components/calendar/unscheduled-sheet";

const VIEWS: { value: CalendarView; label: string }[] = [
  { value: "timeGridDay", label: "Day" },
  { value: "timeGridWeek", label: "Week" },
  { value: "dayGridMonth", label: "Month" },
];

const STEP: Record<CalendarView, (d: Date, n: number) => Date> = {
  timeGridDay: addDays,
  timeGridWeek: addWeeks,
  dayGridMonth: addMonths,
};

/** Open tasks with nothing on the calendar yet: drag them onto a slot to plan them. */
function UnscheduledTray() {
  const ref = useRef<HTMLDivElement>(null);
  const { data: tasks = [], isLoading } = useTasks({ assigneeId: "me", status: "TODO,IN_PROGRESS", unscheduled: "true" });
  useTaskDraggable(ref, tasks.length > 0);

  return (
    <aside className="flex w-64 shrink-0 flex-col rounded-xl border border-border bg-surface max-lg:hidden">
      <div className="border-b border-border px-3 py-2.5">
        <h2 className="text-sm font-medium">Unscheduled</h2>
        <p className="text-xs text-muted">Drag a task onto the calendar to block time.</p>
      </div>
      <div ref={ref} className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {isLoading && Array.from({ length: 4 }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-foreground/5" />)}
        {!isLoading && tasks.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted">Everything is scheduled 🎉</p>}
        {tasks.map((t) => (
          <div
            key={t.id}
            data-task-id={t.id}
            data-task-title={t.title}
            data-task-duration={t.estimateMin ?? 60}
            className="group flex cursor-grab items-start gap-1.5 rounded-lg border border-border bg-background px-2 py-2 text-sm transition-shadow hover:shadow-sm active:cursor-grabbing"
            style={{ borderLeft: `3px solid ${t.project?.color ?? "var(--border)"}` }}
          >
            <GripVertical className="mt-0.5 size-3.5 shrink-0 text-muted opacity-0 group-hover:opacity-100" />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2">{t.title}</p>
              <p className="mt-0.5 text-xs text-muted">{formatMinutes(t.estimateMin ?? 60)}</p>
            </div>
            <PriorityFlag priority={t.priority} />
          </div>
        ))}
      </div>
    </aside>
  );
}

export default function CalendarPage() {
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  // Phones open on Day view (a 7-column week is unreadable at that width); an explicit ?view= always wins.
  const narrow = useMediaQuery("(max-width: 767px)");
  const [view, setView] = useUrlState<CalendarView>("view", narrow ? "timeGridDay" : "timeGridWeek");
  const [userId, setUserId] = useUrlState<string>("user", "");
  const [date, setDate] = useState(() => new Date());
  const [range, setRange] = useState<{ from: Date; to: Date; title: string } | null>(null);
  const [trayOpen, setTrayOpen] = useState(true);
  // Phones and tablets have no room for the tray (and can't drag from it): a button opens the list instead.
  const [sheetOpen, setSheetOpen] = useState(false);
  const { data: unscheduled = [] } = useTasks({ assigneeId: "me", status: "TODO,IN_PROGRESS", unscheduled: "true" });

  const canViewTeam = me?.role === "ADMIN" || me?.role === "MANAGER";
  const team = canViewTeam && userId === "all";
  const viewingOther = team || (!!userId && userId !== me?.id);
  const eventRange: EventRange | null = useMemo(
    () => range && (team ? { from: range.from, to: range.to, team: true } : { from: range.from, to: range.to, userId: viewingOther ? userId : undefined }),
    [range, userId, viewingOther, team],
  );
  const { data: allEvents = [] } = useEvents(eventRange);
  // Team view: people can be hidden with the chips (remembered in the URL, e.g. ?hide=id1,id2).
  const [hideParam, setHideParam] = useUrlState<string>("hide", "");
  const hidden = useMemo(() => new Set(hideParam.split(",").filter(Boolean)), [hideParam]);
  const toggleHidden = (id: string) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setHideParam([...next].join(","));
  };
  const events = useMemo(() => (team ? allEvents.filter((e) => !hidden.has(e.ownerId)) : allEvents), [team, allEvents, hidden]);
  const { handlers, dialog } = useCalendarActions({ readOnly: viewingOther });
  useGoogleSyncOnView();

  return (
    <div className="flex h-[calc(100dvh-6.5rem)] flex-col md:h-[calc(100vh-3rem)]">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Calendar</h1>
        <Button variant="outline" className="h-8" onClick={() => setDate(new Date())}>
          Today
        </Button>
        <div className="flex">
          <Button variant="ghost" className="h-8 px-2" aria-label="Previous" onClick={() => setDate((d) => STEP[view](d, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="ghost" className="h-8 px-2" aria-label="Next" onClick={() => setDate((d) => STEP[view](d, 1))}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <span className="text-sm font-medium">{range?.title}</span>

        <div className="flex w-full items-center gap-2 md:ml-auto md:w-auto">
          {canViewTeam && (
            <select
              value={userId || me?.id || ""}
              onChange={(e) => setUserId(e.target.value === me?.id ? "" : e.target.value)}
              className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm md:flex-none"
              aria-label="Whose calendar"
            >
              <option value={me?.id ?? ""}>My calendar</option>
              <option value="all">Everyone</option>
              <optgroup label="One person">
                {users
                  .filter((u) => u.id !== me?.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </optgroup>
            </select>
          )}
          <div className="inline-flex shrink-0 rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Calendar view">
            {VIEWS.map((v) => (
              <button
                key={v.value}
                onClick={() => setView(v.value)}
                aria-pressed={view === v.value}
                className={cn(
                  "h-7 rounded-md px-2.5 text-sm transition-colors",
                  view === v.value ? "bg-foreground/[0.07] font-medium" : "text-muted hover:text-foreground",
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
          {view !== "dayGridMonth" && <ZoomControl />}
          <ViewOptions />
          {!viewingOther && (
            <Button variant="outline" className="h-8 shrink-0 px-2 lg:hidden" aria-label={`Unscheduled tasks (${unscheduled.length})`} onClick={() => setSheetOpen(true)}>
              <CalendarPlus className="size-4" />
              <span className="tabular-nums">{unscheduled.length}</span>
            </Button>
          )}
          {!viewingOther && (
            <Button variant="ghost" className="h-8 px-2 max-lg:hidden" aria-label="Toggle unscheduled tasks" onClick={() => setTrayOpen((o) => !o)}>
              {trayOpen ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
            </Button>
          )}
        </div>
      </div>

      {team ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Show or hide people">
          {users.map((u) => {
            const shown = !hidden.has(u.id);
            return (
              <button
                key={u.id}
                onClick={() => toggleHidden(u.id)}
                aria-pressed={shown}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
                  shown ? "border-transparent text-foreground" : "border-border text-muted line-through opacity-60",
                )}
                style={shown ? { background: `${u.avatarColor}26` } : undefined}
              >
                <span className="size-2.5 rounded-full" style={{ background: u.avatarColor }} aria-hidden />
                {u.id === me?.id ? "Me" : u.name.split(" ")[0]}
              </button>
            );
          })}
          <span className="ml-1 text-xs text-muted">Others&apos; Google events show as “Busy”.</span>
        </div>
      ) : (
        viewingOther && (
          <p className="mb-3 rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent">
            Viewing {users.find((u) => u.id === userId)?.name}&apos;s calendar (read-only). Their Google events show as “Busy”.
          </p>
        )
      )}

      <div className="flex min-h-0 flex-1 gap-4">
        <div className="min-w-0 flex-1 rounded-xl border border-border bg-surface">
          <ZingCalendar view={view} date={date} events={events} onRangeChange={setRange} colorByPerson={team} {...handlers} />
        </div>
        {trayOpen && !viewingOther && <UnscheduledTray />}
      </div>
      {dialog}
      {sheetOpen && <UnscheduledSheet tasks={unscheduled} day={date} onClose={() => setSheetOpen(false)} />}
    </div>
  );
}
