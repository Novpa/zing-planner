"use client";

import { useCallback, useState } from "react";
import type { ZingCalendarProps } from "./zing-calendar";
import { askScope, EventDialog, type EventDialogState } from "./event-dialog";
import { useCreateEvent, useUpdateEvent } from "@/lib/events";

/** Wires an ZingCalendar to the API: drop tasks, create by selecting, move/resize, click for details. */
export function useCalendarActions({ readOnly = false }: { readOnly?: boolean } = {}) {
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  const create = useCreateEvent();
  const update = useUpdateEvent();
  const close = useCallback(() => setDialog(null), []);

  const handlers: Pick<ZingCalendarProps, "onSelectRange" | "onEventMove" | "onEventClick" | "onTaskDrop" | "editable"> = {
    editable: !readOnly,
    onSelectRange: (range) => setDialog({ mode: "create", ...range }),
    onEventMove: async (id, { start, end, allDay }, revert, event) => {
      // Dragging a block of a series: just it, or it and the following ones, or all of them?
      const scope = event?.seriesId ? await askScope("Move a repeating block", true) : "this";
      if (!scope) return revert();
      update.mutate({ id, patch: { startAt: start, endAt: end, allDay, ...(event?.seriesId && { scope }) } }, { onError: revert });
    },
    onEventClick: (event) => !event.id.startsWith("temp-") && setDialog({ mode: "view", event, readOnly: readOnly || event.source === "google" || !!event.readOnly }),
    onTaskDrop: (taskId, { start, end, allDay }) => create.mutate({ taskId, startAt: start, endAt: end, allDay }),
  };

  return { handlers, dialog: <EventDialog state={dialog} onClose={close} /> };
}
