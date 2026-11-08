"use client";

import { useEffect, useMemo, useRef } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import type { DatesSetArg, EventChangeArg, EventClickArg, EventInput } from "@fullcalendar/core";
import type { DropArg } from "@fullcalendar/interaction";
import type { EventDTO } from "@orbit/shared";

export type CalendarView = "timeGridDay" | "timeGridWeek" | "dayGridMonth";

const DEFAULT_COLOR = "#6366f1";
const DAY_MS = 86_400_000;

function tint(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Meetings imported from Google: neutral color, not draggable (they're edited in Google). */
const EXTERNAL_COLOR = "#64748b";

function toCalendarEvent(e: EventDTO, editable: boolean): EventInput {
  const external = e.source === "google";
  const color = external ? EXTERNAL_COLOR : (e.task?.project?.color ?? DEFAULT_COLOR);
  const isTemp = e.id.startsWith("temp-");
  return {
    id: e.id,
    title: e.title,
    start: e.startAt,
    end: e.endAt,
    allDay: e.allDay,
    editable: editable && !isTemp && !external,
    backgroundColor: tint(color, 0.18),
    borderColor: color,
    textColor: "var(--foreground)",
    classNames: [e.task ? "is-task" : "", e.task?.status === "DONE" ? "is-done" : "", isTemp ? "is-pending" : "", external ? "is-external" : ""].filter(Boolean),
    extendedProps: { dto: e },
  };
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
}: OrbitCalendarProps) {
  const ref = useRef<FullCalendar>(null);

  // Controlled navigation: sync FullCalendar to the view/date props (deferred to avoid flushSync warnings).
  useEffect(() => {
    queueMicrotask(() => ref.current?.getApi().changeView(view, date));
  }, [view, date]);

  const calendarEvents = useMemo(() => events.map((e) => toCalendarEvent(e, editable)), [events, editable]);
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

  return (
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
  );
}
