"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { addDays, addMonths, addWeeks } from "date-fns";
import { ChevronLeft, ChevronRight, LayoutGrid, MoreHorizontal, Trash2 } from "lucide-react";
import type { PlannerDTO, PlannerSpaceDTO, SpaceEventDTO } from "@orbit/shared";
import { ApiError } from "@/lib/api";
import { toCalendarEventDTO, useDeletePlanner, usePlanner, useSpaceEvents, useUpdatePlanner, useUpdateSpaceEvent } from "@/lib/planners";
import { confirmDialog } from "@/lib/confirm";
import { useUrlState } from "@/lib/use-url-state";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/cn";
import { Button, EmptyState } from "@/components/ui";
import { ZingCalendar, type CalendarView } from "@/components/calendar";
import { ViewOptions } from "@/components/calendar/view-options";
import { ZoomControl } from "@/components/calendar/zoom-control";
import { MenuItem, Popover } from "@/components/notes/popover";
import { EditSpacesDialog } from "@/components/templates/planner-dialogs";
import { SpaceEventDialog, type SpaceEventDialogState } from "@/components/templates/space-event-dialog";
import { useOpenTask } from "@/components/tasks/use-open-task";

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

/** The name, renamed in place by whoever can manage the planner. */
function PlannerName({ planner }: { planner: PlannerDTO }) {
  const update = useUpdatePlanner();
  const [draft, setDraft] = useState<string | null>(null);
  if (!planner.canManage) return <h1 className="truncate text-2xl font-semibold">{planner.name}</h1>;
  const save = () => {
    const name = draft?.trim();
    setDraft(null);
    if (name && name !== planner.name) update.mutate({ id: planner.id, patch: { name } });
  };
  return (
    <input
      aria-label="Planner name"
      value={draft ?? planner.name}
      maxLength={100}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(null);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
      className="min-w-0 max-w-full flex-1 truncate rounded-md bg-transparent px-1 -mx-1 text-2xl font-semibold hover:bg-foreground/[0.04] focus:bg-foreground/[0.04] focus:outline-none"
    />
  );
}

function SpaceHeader({ space }: { space: PlannerSpaceDTO }) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2" style={{ boxShadow: `inset 0 3px 0 ${space.color}` }}>
      <span aria-hidden>{space.emoji}</span>
      <h2 className="truncate text-sm font-medium">{space.name}</h2>
    </div>
  );
}

export default function PlannerPage() {
  const { plannerId } = useParams<{ plannerId: string }>();
  const router = useRouter();
  const { data: planner, isLoading, error } = usePlanner(plannerId);
  const remove = useDeletePlanner();
  const move = useUpdateSpaceEvent();
  const spaces = useMemo(() => planner?.spaces ?? [], [planner]);

  const narrow = useMediaQuery("(max-width: 767px)");
  // Several calendars side by side: a 7-day week in each gets cramped, so those open on Day (?view= always wins).
  const [view, setView] = useUrlState<CalendarView>("view", narrow || spaces.length >= 3 ? "timeGridDay" : "timeGridWeek");
  const [tab, setTab] = useUrlState<string>("space", "");
  const [date, setDate] = useState(() => new Date());
  const [range, setRange] = useState<{ from: Date; to: Date; title: string } | null>(null);
  const [dialog, setDialog] = useState<SpaceEventDialogState | null>(null);
  const [editingSpaces, setEditingSpaces] = useState(false);

  const { data: calendar } = useSpaceEvents(
    spaces.map((s) => s.id),
    range,
  );
  const events = useMemo(() => calendar?.events ?? [], [calendar]);
  const taskBlocks = useMemo(() => calendar?.taskBlocks ?? [], [calendar]);
  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const { openTask } = useOpenTask();
  const shown = narrow ? spaces.filter((s) => s.id === (spaces.some((x) => x.id === tab) ? tab : spaces[0]?.id)) : spaces;

  if (isLoading) return <div className="h-[calc(100dvh-6.5rem)] animate-pulse rounded-xl bg-foreground/5 md:h-[calc(100vh-3rem)]" />;
  if (!planner) {
    return (
      <EmptyState icon={<LayoutGrid className="size-8" />} title={error instanceof ApiError && error.status === 404 ? "Planner not found" : "Couldn't load this planner"}>
        It may have been deleted, or it only shows spaces you&apos;re not in. <Link href="/templates" className="text-accent hover:underline">Back to Templates</Link>
      </EmptyState>
    );
  }

  // The space's own blocks, plus its tasks that people scheduled on their personal calendars (read-only here).
  const eventsFor = (space: PlannerSpaceDTO) => [
    ...events.filter((e) => e.spaceId === space.id).map((e) => toCalendarEventDTO(e, space.color)),
    ...taskBlocks.filter((e) => e.spaceId === space.id),
  ];

  return (
    <div className="flex h-[calc(100dvh-6.5rem)] flex-col md:h-[calc(100vh-3rem)]">
      <Link href="/templates" className="mb-1 inline-flex w-fit items-center gap-0.5 text-sm text-muted hover:text-foreground">
        <ChevronLeft className="size-3.5" /> Templates
      </Link>
      <div className="mb-3 flex min-w-0 items-center gap-2">
        <PlannerName planner={planner} />
        {planner.canManage && (
          <>
            <Button variant="outline" className="h-8 shrink-0" onClick={() => setEditingSpaces(true)}>
              Edit spaces
            </Button>
            <Popover
              align="right"
              trigger={({ toggle }) => (
                <Button variant="ghost" className="h-8 px-2" aria-label="More" onClick={toggle}>
                  <MoreHorizontal className="size-4" />
                </Button>
              )}
            >
              {(close) => (
                <MenuItem
                  icon={Trash2}
                  danger
                  onClick={async () => {
                    close();
                    const ok = await confirmDialog({
                      title: `Delete “${planner.name}”?`,
                      message: "The planner goes for everyone. The blocks stay on the spaces' calendars.",
                      confirmLabel: "Delete",
                      danger: true,
                    });
                    if (ok) remove.mutate(planner.id, { onSuccess: () => router.push("/templates") });
                  }}
                >
                  Delete planner
                </MenuItem>
              )}
            </Popover>
          </>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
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
        <div className="flex items-center gap-2 md:ml-auto">
          <div className="inline-flex shrink-0 rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Calendar view">
            {VIEWS.map((v) => (
              <button
                key={v.value}
                onClick={() => setView(v.value)}
                aria-pressed={view === v.value}
                className={cn("h-7 rounded-md px-2.5 text-sm transition-colors", view === v.value ? "bg-foreground/[0.07] font-medium" : "text-muted hover:text-foreground")}
              >
                {v.label}
              </button>
            ))}
          </div>
          {view !== "dayGridMonth" && <ZoomControl />}
          <ViewOptions />
        </div>
      </div>

      {narrow && spaces.length > 1 && (
        <div className="mb-2 flex gap-1 overflow-x-auto" role="tablist" aria-label="Spaces">
          {spaces.map((s) => {
            const active = shown[0]?.id === s.id;
            return (
              <button
                key={s.id}
                role="tab"
                aria-selected={active}
                onClick={() => setTab(s.id)}
                className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm", active ? "border-transparent font-medium" : "border-border text-muted")}
                style={active ? { background: `${s.color}26` } : undefined}
              >
                <span aria-hidden>{s.emoji}</span>
                {s.name}
              </button>
            );
          })}
        </div>
      )}

      {spaces.length === 0 ? (
        <EmptyState icon={<LayoutGrid className="size-8" />} title="No spaces you can see">
          This planner only shows private spaces you&apos;re not a member of.
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-1">
          {shown.map((space, i) => (
            <section
              key={space.id}
              aria-label={space.name}
              className={cn(
                "flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface",
                !narrow && (view === "timeGridDay" ? "min-w-[260px]" : "min-w-[520px]"),
              )}
            >
              <SpaceHeader space={space} />
              <div className="min-h-0 flex-1">
                <ZingCalendar
                  view={view}
                  date={date}
                  events={eventsFor(space)}
                  editable
                  // Every calendar shows the same dates; the first one reports them.
                  onRangeChange={i === 0 ? setRange : undefined}
                  onSelectRange={(r) => setDialog({ mode: "create", spaceId: space.id, when: { start: r.start, end: r.end, allDay: r.allDay } })}
                  onEventClick={(e) => {
                    const event: SpaceEventDTO | undefined = byId.get(e.id);
                    if (event) setDialog({ mode: "edit", event });
                    else if (e.taskId) openTask(e.taskId);
                  }}
                  onEventMove={(id, r, revert) => move.mutate({ id, patch: { startAt: r.start, endAt: r.end, allDay: r.allDay } }, { onError: revert })}
                />
              </div>
            </section>
          ))}
        </div>
      )}

      {dialog && <SpaceEventDialog key={dialog.mode === "edit" ? dialog.event.id : "new"} state={dialog} spaces={spaces} onClose={() => setDialog(null)} />}
      {editingSpaces && <EditSpacesDialog planner={planner} onClose={() => setEditingSpaces(false)} />}
    </div>
  );
}
