"use client";

import dynamic from "next/dynamic";
import { CalendarSkeleton } from "@/components/skeletons";

/** FullCalendar is browser-only (time zones, layout measurement), so never server-render it. */
export const OrbitCalendar = dynamic(() => import("./orbit-calendar").then((m) => m.OrbitCalendar), {
  ssr: false,
  loading: () => <CalendarSkeleton />,
});
export type { CalendarView } from "./orbit-calendar";
export { useCalendarActions } from "./use-calendar-actions";
export { useTaskDraggable } from "./use-task-draggable";
