"use client";

import { useEffect, type RefObject } from "react";
import { Draggable } from "@fullcalendar/interaction";

/**
 * Makes elements with `data-task-id` inside `container` draggable onto an OrbitCalendar.
 * The drop preview uses `data-task-title` and `data-task-duration` (minutes).
 */
export function useTaskDraggable(container: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    if (!enabled || !container.current) return;
    const el = container.current;
    el.dataset.calendarDrag = ""; // task rows inside skip native drag so this one can run
    const draggable = new Draggable(el, {
      itemSelector: "[data-task-id]",
      minDistance: 6, // keep plain clicks opening the task
      eventData: (el) => ({
        title: el.getAttribute("data-task-title") ?? "",
        duration: { minutes: Number(el.getAttribute("data-task-duration")) || 60 },
        create: false, // we create the event through the API instead
      }),
    });
    return () => {
      draggable.destroy();
      delete el.dataset.calendarDrag;
    };
  }, [container, enabled]);
}
