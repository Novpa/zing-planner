"use client";

import { useEffect, useMemo, useRef } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import type { DatesSetArg, EventChangeArg, EventClickArg, EventContentArg, EventInput } from "@fullcalendar/core";
import type { DropArg } from "@fullcalendar/interaction";
import type { EventDTO } from "@orbit/shared";
import { useCalendarPrefs, type CalendarEventStyle } from "@/lib/calendar-prefs";
import { cn } from "@/lib/cn";

export type CalendarView = "timeGridDay" | "timeGridWeek" | "dayGridMonth";

const DEFAULT_COLOR = "#6366f1";
const DAY_MS = 86_400_000;

function tint(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Meetings imported from Google without their own color: neutral, not draggable (they're edited in Google). */
const EXTERNAL_COLOR = "#64748b";

/** White or near-black text, whichever reads better on a solid fill. */
function readableOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111111" : "#ffffff";
}

function toCalendarEvent(e: EventDTO, editable: boolean, style: CalendarEventStyle, byPerson: boolean): EventInput {
  const external = e.source === "google";
  // Team view: one color per person, so you can tell whose block is whose.
  const color = byPerson ? e.owner.avatarColor : (e.color ?? (external ? EXTERNAL_COLOR : (e.task?.project?.color ?? DEFAULT_COLOR)));
  const isTemp = e.id.startsWith("temp-");
  const look =
    style === "solid"
      ? { backgroundColor: color, borderColor: color, textColor: readableOn(color) }
      : style === "outline"
        ? { backgroundColor: "var(--surface)", borderColor: color, textColor: "var(--foreground)" }
        : { backgroundColor: tint(color, 0.2), borderColor: color, textColor: "var(--foreground)" };
  return {
    id: e.id,
    title: e.title,
    start: e.startAt,
    end: e.endAt,
    allDay: e.allDay,
    editable: editable && !isTemp && !external,
    ...look,
    classNames: [e.task ? "is-task" : "", e.task?.status === "DONE" ? "is-done" : "", isTemp ? "is-pending" : "", external ? "is-external" : "", e.busy ? "is-busy" : ""].filter(Boolean),
    extendedProps: { dto: e, who: byPerson ? e.owner.name.split(" ")[0] : null },
  };
}

const timeLabel = (d: Date) =>
  d.toLocaleTimeString(undefined, { hour: "numeric", minute: d.getMinutes() ? "2-digit" : undefined }).replace(" ", "").toLowerCase();

/** Title first (what people scan for), time second; short blocks put both on one line so the title survives. */
function renderEvent(arg: EventContentArg) {
  const { event, view } = arg;
  if (event.allDay || view.type === "dayGridMonth") return undefined; // FullCalendar's compact rendering suits these
  const minutes = event.end && event.start ? (event.end.getTime() - event.start.getTime()) / 60_000 : 60;
  const time = event.start ? `${timeLabel(event.start)}${event.end ? ` – ${timeLabel(event.end)}` : ""}` : "";
  const who = event.extendedProps.who as string | null;
  if (minutes <= 30) {
    return (
      <div className="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
        {who && <span className="shrink-0 text-[0.85em] font-medium opacity-80">{who}:</span>}
        <span className="truncate font-semibold">{event.title}</span>
        <span className="shrink-0 text-[0.85em] opacity-75">{event.start && timeLabel(event.start)}</span>
      </div>
    );
  }
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      {who && <span className="truncate text-[0.85em] font-medium opacity-80">{who}</span>}
      <span className="line-clamp-3 font-semibold leading-snug">{event.title}</span>
      <span className="mt-0.5 truncate text-[0.85em] opacity-75">{time}</span>
    </div>
  );
}

export interface OrbitCalendarProps {
  view: CalendarView;
  /** Any date inside the range to show; navigation is controlled by changing this. */
  date: Date;
  events: EventDTO[];
  editable: boolean;
  height?: string | number;
  /** Visible range changed (navigation or view switch). */
  onRangeChange?: (range: { from: Date; to: Date; title: string }) => void;
  onSelectRange?: (range: { start: Date; end: Date; allDay: boolean }) => void;
  onEventMove?: (id: string, range: { start: Date; end: Date; allDay: boolean }, revert: () => void) => void;
  onEventClick?: (event: EventDTO) => void;
  /** A task was dropped from an external list (see useTaskDraggable). */
  onTaskDrop?: (taskId: string, range: { start: Date; end: Date; allDay: boolean }) => void;
  /** Team view: color blocks by person and label them with the person's first name. */
  colorByPerson?: boolean;
}

export function OrbitCalendar({
  view,
  date,
  events,
  editable,
  height = "100%",
  onRangeChange,
  onSelectRange,
  onEventMove,
  onEventClick,
  onTaskDrop,
  colorByPerson = false,
}: OrbitCalendarProps) {
  const ref = useRef<FullCalendar>(null);
  const [prefs] = useCalendarPrefs();

  // Controlled navigation: sync FullCalendar to the view/date props (deferred to avoid flushSync warnings).
  useEffect(() => {
    queueMicrotask(() => ref.current?.getApi().changeView(view, date));
  }, [view, date]);

  const calendarEvents = useMemo(
    () => events.map((e) => toCalendarEvent(e, editable, prefs.eventStyle, colorByPerson)),
    [events, editable, prefs.eventStyle, colorByPerson],
  );
  const scrollTime = useMemo(() => {
    const h = Math.max(0, new Date().getHours() - 1);
    return `${String(h).padStart(2, "0")}:00:00`;
  }, []);

  function handleChange(info: EventChangeArg) {
    const { event } = info;
    const start = event.start!;
    const end = event.end ?? new Date(start.getTime() + (event.allDay ? DAY_MS : 60 * 60_000));
    onEventMove?.(event.id, { start, end, allDay: event.allDay }, info.revert);
  }

  function handleDrop(info: DropArg) {
    const el = info.draggedEl as HTMLElement;
    const taskId = el.dataset.taskId;
    if (!taskId) return;
    const minutes = Number(el.dataset.taskDuration) || 60;
    const start = info.date;
    const end = info.allDay ? new Date(start.getTime() + DAY_MS) : new Date(start.getTime() + minutes * 60_000);
    onTaskDrop?.(taskId, { start, end, allDay: info.allDay });
  }

  // Block size changes slot height (CSS); FullCalendar re-measures after the class changes.
  useEffect(() => {
    queueMicrotask(() => ref.current?.getApi().updateSize());
  }, [prefs.density]);

  return (
    <div className={cn("h-full", `fc-density-${prefs.density}`, `fc-style-${prefs.eventStyle}`)}>
    <FullCalendar
      ref={ref}
      plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
      initialView={view}
      initialDate={date}
      headerToolbar={false}
      height={height}
      events={calendarEvents}
      editable={editable}
      selectable={editable}
      selectMirror
      droppable={editable}
      nowIndicator
      dayHeaders={view !== "timeGridDay"}
      allDaySlot
      allDayText="All day"
      slotDuration="00:30:00"
      snapDuration="00:15:00"
      scrollTime={scrollTime}
      scrollTimeReset={false}
      firstDay={1}
      dayMaxEvents={3}
      eventTimeFormat={{ hour: "numeric", minute: "2-digit", meridiem: "short" }}
      eventMinHeight={prefs.density === "compact" ? 20 : 28}
      eventContent={renderEvent}
      expandRows
      slotLabelFormat={{ hour: "numeric", meridiem: "short" }}
      datesSet={(arg: DatesSetArg) => onRangeChange?.({ from: arg.start, to: arg.end, title: arg.view.title })}
      select={(arg) => {
        onSelectRange?.({ start: arg.start, end: arg.end, allDay: arg.allDay });
        arg.view.calendar.unselect();
      }}
      eventClick={(arg: EventClickArg) => {
        arg.jsEvent.preventDefault();
        onEventClick?.(arg.event.extendedProps.dto as EventDTO);
      }}
      eventDrop={handleChange}
      eventResize={handleChange}
      drop={handleDrop}
    />
    </div>
  );
}
