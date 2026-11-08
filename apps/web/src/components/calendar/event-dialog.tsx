"use client";

import { useEffect, useState } from "react";
import { format, isSameDay } from "date-fns";
import { ArrowUpRight, CalendarDays, Clock, ExternalLink, Trash2 } from "lucide-react";
import type { EventDTO } from "@orbit/shared";
import { useCreateEvent, useDeleteEvent, useUpdateEvent } from "@/lib/events";
import { useUpdateTask } from "@/lib/tasks";
import { cn } from "@/lib/cn";
import { Button, Input } from "@/components/ui";
import { StatusCheckbox } from "@/components/tasks/status-checkbox";
import { useOpenTask } from "@/components/tasks/use-open-task";

const DAY_MS = 86_400_000;

export function formatRange(start: Date, end: Date, allDay: boolean) {
  if (allDay) {
    const last = new Date(end.getTime() - DAY_MS); // all-day ends are exclusive
    return isSameDay(start, last) ? `${format(start, "EEE, MMM d")} · All day` : `${format(start, "MMM d")} – ${format(last, "MMM d")} · All day`;
  }
  const t = (d: Date) => format(d, d.getMinutes() ? "h:mm" : "h") + format(d, "aaa");
  if (isSameDay(start, end)) return `${format(start, "EEE, MMM d")} · ${t(start)} – ${t(end)}`;
  return `${format(start, "MMM d")} ${t(start)} – ${format(end, "MMM d")} ${t(end)}`;
}

export type EventDialogState =
  | { mode: "create"; start: Date; end: Date; allDay: boolean }
  | { mode: "view"; event: EventDTO; readOnly: boolean };

function Shell({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[20vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-2xl">{children}</div>
    </div>
  );
}

function CreateEvent({ state, onClose }: { state: Extract<EventDialogState, { mode: "create" }>; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const create = useCreateEvent();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        create.mutate({ title: title.trim(), startAt: state.start, endAt: state.end, allDay: state.allDay });
        onClose();
      }}
    >
      <Input autoFocus placeholder="Add title, e.g. Focus time" value={title} onChange={(e) => setTitle(e.target.value)} className="h-10 text-base" />
      <p className="mt-3 flex items-center gap-2 text-sm text-muted">
        <Clock className="size-4" /> {formatRange(state.start, state.end, state.allDay)}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!title.trim()}>
          Create
        </Button>
      </div>
    </form>
  );
}

function ViewEvent({ state, onClose }: { state: Extract<EventDialogState, { mode: "view" }>; onClose: () => void }) {
  const { event, readOnly } = state;
  const [title, setTitle] = useState(event.title);
  const update = useUpdateEvent();
  const remove = useDeleteEvent();
  const updateTask = useUpdateTask();
  const { openTask } = useOpenTask();
  const task = event.task;

  const saveTitle = () => title.trim() && title.trim() !== event.title && update.mutate({ id: event.id, patch: { title: title.trim() } });

  return (
    <div>
      {readOnly ? (
        <h2 className="text-base font-semibold">{event.title}</h2>
      ) : (
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => e.key === "Enter" && (saveTitle(), onClose())}
          className="h-10 text-base font-semibold"
          aria-label="Event title"
        />
      )}
      <p className="mt-3 flex items-center gap-2 text-sm text-muted">
        <Clock className="size-4" /> {formatRange(new Date(event.startAt), new Date(event.endAt), event.allDay)}
      </p>

      {task && (
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
          {!readOnly && (
            <StatusCheckbox
              status={task.status}
              priority={task.priority}
              onToggle={() => updateTask.mutate({ id: task.id, patch: { status: task.status === "DONE" ? "TODO" : "DONE" } })}
            />
          )}
          <div className="min-w-0 flex-1">
            <p className={cn("truncate text-sm", task.status === "DONE" && "text-muted line-through")}>{task.title}</p>
            {task.project && (
              <p className="flex items-center gap-1.5 text-xs text-muted">
                <span className="size-2 rounded-full" style={{ background: task.project.color }} /> {task.project.name}
              </p>
            )}
          </div>
          <Button
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => {
              onClose();
              openTask(task.id);
            }}
          >
            Open <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
      )}

      {event.externalUrl && (
        <a
          href={event.externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
        >
          <CalendarDays className="size-4" />
          {event.source === "google" ? "Open in Google Calendar" : "Also in Google Calendar"}
          <ExternalLink className="size-3.5" />
        </a>
      )}

      <div className="mt-5 flex items-center justify-between">
        {!readOnly ? (
          <Button
            variant="ghost"
            className="h-8 px-2 text-muted hover:text-danger"
            onClick={() => {
              remove.mutate(event.id);
              onClose();
            }}
          >
            <Trash2 className="size-4" /> {task ? "Unschedule" : "Delete"}
          </Button>
        ) : (
          <span className="text-xs text-muted">{event.source === "google" ? "From Google Calendar · edit it there" : "View only"}</span>
        )}
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

export function EventDialog({ state, onClose }: { state: EventDialogState | null; onClose: () => void }) {
  if (!state) return null;
  return (
    <Shell onClose={onClose}>
      {state.mode === "create" ? <CreateEvent state={state} onClose={onClose} /> : <ViewEvent key={state.event.id} state={state} onClose={onClose} />}
    </Shell>
  );
}
