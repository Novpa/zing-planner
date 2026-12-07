"use client";

import dynamic from "next/dynamic";
import { CalendarSkeleton } from "@/components/skeletons";

/** FullCalendar is browser-only (time zones, layout measurement), so never server-render it. */
export const ZingCalendar = dynamic(() => import("./zing-calendar").then((m) => m.ZingCalendar), {
  ssr: false,
  loading: () => <CalendarSkeleton />,
});
export type { CalendarView } from "./zing-calendar";
export { useCalendarActions } from "./use-calendar-actions";
export { useTaskDraggable } from "./use-task-draggable";
