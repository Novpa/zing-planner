"use client";

import { useId, useMemo, useState } from "react";
import { addDays, differenceInMinutes, format, isSameDay, startOfDay } from "date-fns";
import { ArrowUpRight, CalendarDays, Check, Clock, ExternalLink, Trash2 } from "lucide-react";
import { EVENT_COLORS, type EventColor, type EventDTO, type Repeat, type SeriesScope } from "@orbit/shared";
import { useCreateEvent, useDeleteEvent, useUpdateEvent } from "@/lib/events";
import { useCallsStatus, useStartCall } from "@/lib/calls";
import { useMe } from "@/lib/auth";
import { allLists, useSpaces } from "@/lib/spaces";
import { StartCallButton } from "@/components/calls/call-button";
import { useUpdateTask } from "@/lib/tasks";
import { formatMinutes } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { Avatar, Button, Input, Label } from "@/components/ui";
import { Modal } from "@/components/modal";
import { chooseDialog } from "@/lib/confirm";
import { RepeatPicker } from "./repeat-picker";
import { StatusCheckbox } from "@/components/tasks/status-checkbox";
import { useOpenTask } from "@/components/tasks/use-open-task";

const DAY_MS = 86_400_000;
const AUTO_COLOR = "#6366f1";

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

// ---------- Color picker: native radios, so arrows/Space and screen readers just work

export function ColorPicker({
  value,
  onChange,
  autoColor,
  autoLabel = "Automatic (project color)",
}: {
  value: string | null;
  onChange: (c: EventColor | null) => void;
  autoColor: string;
  autoLabel?: string;
}) {
  const name = useId();
  const options: { hex: string | null; label: string; swatch: string }[] = [
    { hex: null, label: autoLabel, swatch: autoColor },
    ...EVENT_COLORS.map((c) => ({ hex: c.hex, label: c.name, swatch: c.hex })),
  ];
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Color</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.label} title={o.label} className="relative cursor-pointer">
            <input
              type="radio"
              name={name}
              className="peer sr-only"
              checked={value === o.hex}
              onChange={() => onChange(o.hex as EventColor | null)}
              aria-label={o.label}
            />
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-white ring-offset-2 ring-offset-surface transition-shadow",
                "peer-checked:ring-2 peer-checked:ring-foreground/70 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-accent",
                o.hex === null && "border-2 border-dashed border-white/70",
              )}
              style={{ background: o.swatch }}
            >
              {value === o.hex && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// ---------- Date & time editor

export interface When {
  start: Date;
  end: Date;
  allDay: boolean;
}

const hhmm = (d: Date) => format(d, "HH:mm");
function at(day: string, time: string) {
  const [y, m, d] = day.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min);
}

export function WhenEditor({ value, onChange }: { value: When; onChange: (w: When) => void }) {
  const id = useId();
  const day = format(value.start, "yyyy-MM-dd");
  const minutes = differenceInMinutes(value.end, value.start);
  const invalid = value.end <= value.start;

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium">When</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="date"
          aria-label="Date"
          value={day}
          onChange={(e) => {
            if (!e.target.value) return;
            const length = value.end.getTime() - value.start.getTime();
            const start = value.allDay ? at(e.target.value, "00:00") : at(e.target.value, hhmm(value.start));
            onChange({ ...value, start, end: new Date(start.getTime() + length) });
          }}
          className="w-auto"
        />
        {!value.allDay && (
          <>
            <Input type="time" aria-label="Start time" value={hhmm(value.start)} onChange={(e) => e.target.value && onChange({ ...value, start: at(day, e.target.value), end: new Date(at(day, e.target.value).getTime() + Math.max(minutes, 15) * 60_000) })} className="w-auto" />
            <span className="text-muted" aria-hidden>
              –
            </span>
            <Input type="time" aria-label="End time" value={hhmm(value.end)} onChange={(e) => e.target.value && onChange({ ...value, end: at(format(value.end, "yyyy-MM-dd"), e.target.value) })} className="w-auto" />
          </>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input
            id={id}
            type="checkbox"
            className="size-4 accent-[var(--accent)]"
            checked={value.allDay}
            onChange={(e) => {
              const start = startOfDay(value.start);
              onChange(e.target.checked ? { start, end: addDays(start, 1), allDay: true } : { start: at(day, "09:00"), end: at(day, "10:00"), allDay: false });
            }}
          />
          All day
        </label>
        <span className={cn("text-xs", invalid ? "text-danger" : "text-muted")} role={invalid ? "alert" : undefined}>
          {invalid ? "End must be after start" : value.allDay ? "" : formatMinutes(minutes)}
        </span>
      </div>
    </fieldset>
  );
}

// ---------- "Add to list": the block becomes a task in that list

function ListPicker({ value, onChange }: { value: string; onChange: (listId: string) => void }) {
  const { data: spaces = [] } = useSpaces();
  const id = useId();
  if (!spaces.length) return null;
  return (
    <div>
      <Label htmlFor={id}>Add to list</Label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
        <option value="">Don&apos;t add to a list (just a time block)</option>
        {spaces.map((s) => (
          <optgroup key={s.id} label={`${s.emoji} ${s.name}`}>
            {allLists([s]).map((p) => (
              <option key={p.list.id} value={p.list.id}>
                {p.list.emoji ? `${p.list.emoji} ` : ""}
                {p.folder ? `${p.folder.name} › ` : ""}
                {p.list.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {value && <p className="mt-1 text-xs text-muted">Creates a task in this list, assigned to you, with this block&apos;s length as its estimate.</p>}
    </div>
  );
}

// ---------- Create / edit / view

function BlockForm({
  initial,
  autoColor,
  submitLabel,
  onSubmit,
  onCancel,
  extra,
  showList = false,
}: {
  initial: { title: string; description: string; when: When; color: string | null; repeat?: Repeat | null };
  autoColor: string;
  submitLabel: string;
  onSubmit: (v: { title: string; description: string | null; when: When; color: EventColor | null; listId: string | null; repeat: Repeat | null }) => void;
  onCancel: () => void;
  extra?: React.ReactNode;
  /** Offer "Add to list" (blocks that aren't a task yet). */
  showList?: boolean;
}) {
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [when, setWhen] = useState(initial.when);
  const [color, setColor] = useState(initial.color as EventColor | null);
  const [listId, setListId] = useState("");
  const [repeat, setRepeat] = useState<Repeat | null>(initial.repeat ?? null);
  const repeatChanged = JSON.stringify(repeat) !== JSON.stringify(initial.repeat ?? null);
  const dirty = !!listId || repeatChanged || title !== initial.title || description !== initial.description || color !== initial.color || +when.start !== +initial.when.start || +when.end !== +initial.when.end || when.allDay !== initial.when.allDay;
  const valid = !!title.trim() && when.end > when.start;
  const titleId = useId();
  const descriptionId = useId();

  return (
    <form
      className="space-y-5 px-5 pb-5 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit({ title: title.trim(), description: description.trim() || null, when, color, listId: listId || null, repeat });
      }}
    >
      <div>
        <Label htmlFor={titleId}>Title</Label>
        <Input id={titleId} data-autofocus placeholder="e.g. Focus time" value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 text-base" />
      </div>
      <WhenEditor value={when} onChange={setWhen} />
      <RepeatPicker value={repeat} onChange={setRepeat} start={when.start} />
      <div>
        <Label htmlFor={descriptionId}>Description</Label>
        <textarea
          id={descriptionId}
          rows={3}
          maxLength={10_000}
          placeholder="Agenda, notes, links…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="block max-h-60 min-h-20 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-relaxed placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
        />
      </div>
      {showList && <ListPicker value={listId} onChange={setListId} />}
      <ColorPicker value={color} onChange={setColor} autoColor={autoColor} />
      {extra}
      <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {submitLabel === "Create" ? "Cancel" : "Close"}
        </Button>
        <Button type="submit" disabled={!valid || (submitLabel !== "Create" && !dirty)}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** A block's notes, read-only (e.g. a Google meeting's dial-in and agenda). Links are clickable. */
function Description({ text }: { text: string }) {
  return (
    <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-foreground/[0.03] px-3 py-2 text-sm leading-relaxed">
      {text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-accent underline-offset-2 hover:underline">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function TaskCard({ event, onClose, readOnly }: { event: EventDTO; onClose: () => void; readOnly: boolean }) {
  const updateTask = useUpdateTask();
  const { openTask } = useOpenTask();
  // The dialog holds the block as it was when clicked, so the checkbox keeps its own state and flips at once.
  const [status, setStatus] = useState(event.task?.status);
  const task = event.task;
  if (!task || !status) return null;
  const toggle = () => {
    const before = status;
    const next = status === "DONE" ? "TODO" : "DONE";
    setStatus(next);
    updateTask.mutate({ id: task.id, patch: { status: next } }, { onError: () => setStatus(before) });
  };
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
      {!readOnly && <StatusCheckbox status={status} priority={task.priority} onToggle={toggle} />}
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm", status === "DONE" && "text-muted line-through")}>{task.title}</p>
        {task.project && (
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <span className="size-2 rounded-full" style={{ background: task.project.color }} /> {task.project.name}
          </p>
        )}
      </div>
      <Button
        type="button"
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
  );
}

function ExternalLinkRow({ event }: { event: EventDTO }) {
  if (!event.externalUrl) return null;
  return (
    <a href={event.externalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline">
      <CalendarDays className="size-4" aria-hidden />
      {event.source === "google" ? "Open in Google Calendar" : "Also in Google Calendar"}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/** Opens a video call for this block; share the call page link with whoever should join. */
function EventCallRow({ event, onClose }: { event: EventDTO; onClose: () => void }) {
  const { data: me } = useMe();
  const { data: status } = useCallsStatus();
  const start = useStartCall();
  if (!status?.enabled || event.allDay || event.ownerId !== me?.id) return null;
  return (
    <StartCallButton
      input={{ eventId: event.id }}
      label="Start video call"
      className="-ml-3 text-accent hover:text-accent"
      pending={start.isPending}
      onStart={(input) => start.mutate(input, { onSuccess: onClose })}
    />
  );
}

function ViewEvent({ event, readOnly, onClose }: { event: EventDTO; readOnly: boolean; onClose: () => void }) {
  const { data: me } = useMe();
  const update = useUpdateEvent();
  const remove = useDeleteEvent();
  const autoColor = event.task?.project?.color ?? AUTO_COLOR;
  const when = useMemo(() => ({ start: new Date(event.startAt), end: new Date(event.endAt), allDay: event.allDay }), [event]);

  if (readOnly) {
    return (
      <div className="space-y-4 px-5 pb-5 pt-3">
        <p className="flex items-center gap-2 text-sm text-muted">
          <span className="size-3 shrink-0 rounded-full" style={{ background: event.color ?? (event.source === "google" ? "#64748b" : autoColor) }} aria-hidden />
          <Clock className="size-4" aria-hidden /> {formatRange(when.start, when.end, when.allDay)}
        </p>
        {event.ownerId !== me?.id && (
          <p className="flex items-center gap-2 text-sm">
            <Avatar name={event.owner.name} color={event.owner.avatarColor} size={22} />
            <span>
              {event.source === "space" ? "Added by " : "On "}
              <strong>{event.owner.name}</strong>
              {event.source === "space" ? " to a space calendar" : "’s calendar"}
              {event.busy && <span className="block text-xs text-muted">Private event: only the time is shared.</span>}
            </span>
          </p>
        )}
        {event.description && <Description text={event.description} />}
        <TaskCard event={event} onClose={onClose} readOnly />
        <ExternalLinkRow event={event} />
        <EventCallRow event={event} onClose={onClose} />
        <div className="flex items-center justify-between border-t border-border pt-4">
          <span className="text-xs text-muted">{event.busy ? "View only" : event.source === "google" ? "From Google Calendar · edit it there" : event.source === "space" ? "Shared space block · change it in Templates" : "View only"}</span>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  return (
    <BlockForm
      initial={{ title: event.title, description: event.description ?? "", when, color: event.color, repeat: event.repeat ?? null }}
      autoColor={autoColor}
      submitLabel="Save"
      onCancel={onClose}
      showList={!event.task}
      onSubmit={async ({ title, description, when: w, color, listId, repeat }) => {
        const repeatChanged = JSON.stringify(repeat) !== JSON.stringify(event.repeat ?? null);
        // A repeating block: which blocks the change is for (a new repeat rule is never just this one).
        const scope = event.seriesId ? await askScope("Save changes to a repeating block", !repeatChanged) : "this";
        if (!scope) return;
        update.mutate({
          id: event.id,
          patch: { title, description, startAt: w.start, endAt: w.end, allDay: w.allDay, color, ...(listId && { listId }), ...(repeatChanged && { repeat }), ...(event.seriesId && { scope }) },
        });
        onClose();
      }}
      extra={
        <div className="space-y-3">
          <TaskCard event={event} onClose={onClose} readOnly={false} />
          <ExternalLinkRow event={event} />
          <EventCallRow event={event} onClose={onClose} />
          <Button
            type="button"
            variant="ghost"
            className="h-8 px-2 text-muted hover:text-danger"
            onClick={async () => {
              const scope = event.seriesId ? await askScope("Delete a repeating block", true) : "this";
              if (!scope) return;
              remove.mutate({ id: event.id, scope });
              onClose();
            }}
          >
            <Trash2 className="size-4" /> {event.task ? "Unschedule" : "Delete block"}
          </Button>
        </div>
      }
    />
  );
}

/** Google's question for a block in a series: this one, this and the following ones, or all. */
export function askScope(title: string, allowThis: boolean) {
  return chooseDialog<SeriesScope>({
    title,
    choices: [
      ...(allowThis ? [{ value: "this" as const, label: "This event" }] : []),
      { value: "following", label: "This and following events" },
      { value: "all", label: "All events" },
    ],
  });
}

export function EventDialog({ state, onClose }: { state: EventDialogState | null; onClose: () => void }) {
  const create = useCreateEvent();
  if (!state) return null;
  if (state.mode === "create") {
    return (
      <Modal title="New block" onClose={onClose}>
        <BlockForm
          initial={{ title: "", description: "", when: { start: state.start, end: state.end, allDay: state.allDay }, color: null }}
          autoColor={AUTO_COLOR}
          submitLabel="Create"
          onCancel={onClose}
          showList
          onSubmit={({ title, description, when, color, listId, repeat }) => {
            create.mutate({ title, description, startAt: when.start, endAt: when.end, allDay: when.allDay, color, listId, repeat });
            onClose();
          }}
        />
      </Modal>
    );
  }
  return (
    <Modal title={state.readOnly ? state.event.title : "Edit block"} onClose={onClose}>
      <ViewEvent key={state.event.id} event={state.event} readOnly={state.readOnly} onClose={onClose} />
    </Modal>
  );
}
