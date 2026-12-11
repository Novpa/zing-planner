"use client";

import { useCallback, useState } from "react";
import type { ZingCalendarProps } from "./zing-calendar";
import { EventDialog, type EventDialogState } from "./event-dialog";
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
    onEventMove: (id, { start, end, allDay }, revert) =>
      update.mutate({ id, patch: { startAt: start, endAt: end, allDay } }, { onError: revert }),
    onEventClick: (event) => !event.id.startsWith("temp-") && setDialog({ mode: "view", event, readOnly: readOnly || event.source === "google" || !!event.readOnly }),
    onTaskDrop: (taskId, { start, end, allDay }) => create.mutate({ taskId, startAt: start, endAt: end, allDay }),
  };

  return { handlers, dialog: <EventDialog state={dialog} onClose={close} /> };
}
