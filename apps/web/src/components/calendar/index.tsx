"use client";

import dynamic from "next/dynamic";

/** FullCalendar is browser-only (time zones, layout measurement), so never server-render it. */
export const OrbitCalendar = dynamic(() => import("./orbit-calendar").then((m) => m.OrbitCalendar), {
  ssr: false,
  loading: () => <div className="h-full min-h-96 animate-pulse rounded-xl bg-foreground/[0.04]" />,
});
export type { CalendarView } from "./orbit-calendar";
export { useCalendarActions } from "./use-calendar-actions";
export { useTaskDraggable } from "./use-task-draggable";
