"use client";

import { useId, useMemo, useState } from "react";
import { ArrowUpRight, Trash2 } from "lucide-react";
import { PLANNER_LIST_NAME, type EventColor, type PlannerSpaceDTO, type SpaceEventDTO } from "@orbit/shared";
import { useCreateSpaceEvent, useDeleteSpaceEvent, useUpdateSpaceEvent } from "@/lib/planners";
import { useSpaces } from "@/lib/spaces";
import { useUsers } from "@/lib/users";
import { confirmDialog } from "@/lib/confirm";
import { cn } from "@/lib/cn";
import { Avatar, Button, Input, Label } from "@/components/ui";
import { Modal } from "@/components/modal";
import { ColorPicker, WhenEditor, type When } from "@/components/calendar/event-dialog";
import { useOpenTask } from "@/components/tasks/use-open-task";

export type SpaceEventDialogState = { mode: "create"; spaceId: string; when: When } | { mode: "edit"; event: SpaceEventDTO };

/** Which list of the space the block's task goes in, grouped by folder. "" = the space's Planner list. */
function ListPicker({ spaceId, value, onChange }: { spaceId: string; value: string; onChange: (id: string) => void }) {
  const { data: spaces = [] } = useSpaces();
  const space = spaces.find((s) => s.id === spaceId);
  const id = useId();
  const plannerList = space?.lists.find((l) => l.name === PLANNER_LIST_NAME);
  return (
    <div>
      <Label htmlFor={id}>Task goes in</Label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
        {!plannerList && <option value="">{PLANNER_LIST_NAME} (new list in this space)</option>}
        {!!space?.lists.length && (
          <optgroup label="No folder">
            {space.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.emoji ? `${l.emoji} ` : ""}
                {l.name}
              </option>
            ))}
          </optgroup>
        )}
        {space?.folders
          .filter((f) => f.lists.length)
          .map((f) => (
            <optgroup key={f.id} label={`${f.emoji} ${f.name}`}>
              {f.lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.emoji ? `${l.emoji} ` : ""}
                  {l.name}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
      <p className="mt-1 text-xs text-muted">The block is a task there, assigned to you, with the block&apos;s length as its estimate.</p>
    </div>
  );
}

/** Whose personal calendars show the block: everyone who can see the space, or people picked from them. */
function AudiencePicker({
  spaceId,
  everyone,
  attendeeIds,
  onChange,
}: {
  spaceId: string;
  everyone: boolean;
  attendeeIds: string[];
  onChange: (v: { everyone: boolean; attendeeIds: string[] }) => void;
}) {
  const { data: spaces = [] } = useSpaces();
  const { data: users = [] } = useUsers();
  const space = spaces.find((s) => s.id === spaceId);
  // Private spaces: only their members can be picked (nobody else can see the block).
  const people = useMemo(() => (space?.isPrivate ? users.filter((u) => space.memberIds.includes(u.id)) : users), [space, users]);
  const name = useId();
  const toggle = (id: string) => onChange({ everyone, attendeeIds: attendeeIds.includes(id) ? attendeeIds.filter((x) => x !== id) : [...attendeeIds, id] });

  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Show on the calendars of</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input type="radio" name={name} className="size-4 accent-[var(--accent)]" checked={everyone} onChange={() => onChange({ everyone: true, attendeeIds })} />
          Everyone in {space?.isPrivate ? "this space" : "the company (public space)"}
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input type="radio" name={name} className="size-4 accent-[var(--accent)]" checked={!everyone} onChange={() => onChange({ everyone: false, attendeeIds })} />
          People I pick
        </label>
      </div>
      {!everyone && (
        <div className="mt-2 max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1">
          {people.map((u) => (
            <label key={u.id} className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-foreground/[0.04]">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={attendeeIds.includes(u.id)} onChange={() => toggle(u.id)} />
              <Avatar name={u.name} color={u.avatarColor} size={20} />
              <span className="truncate">{u.name}</span>
            </label>
          ))}
        </div>
      )}
      {!everyone && !attendeeIds.length && <p className="mt-1 text-xs text-muted">Nobody picked: it only shows on this space calendar.</p>}
    </fieldset>
  );
}

/** Add a block (a task) to a space's calendar, or change or remove one. */
export function SpaceEventDialog({ state, spaces, onClose }: { state: SpaceEventDialogState; spaces: PlannerSpaceDTO[]; onClose: () => void }) {
  const create = useCreateSpaceEvent();
  const update = useUpdateSpaceEvent();
  const remove = useDeleteSpaceEvent();
  const { openTask } = useOpenTask();
  const { data: tree = [] } = useSpaces();
  const editing = state.mode === "edit" ? state.event : null;
  const spaceId = editing?.spaceId ?? (state.mode === "create" ? state.spaceId : "");
  const space = spaces.find((s) => s.id === spaceId);
  const plannerList = tree.find((s) => s.id === spaceId)?.lists.find((l) => l.name === PLANNER_LIST_NAME);

  const [title, setTitle] = useState(editing?.title ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [when, setWhen] = useState<When>(
    editing ? { start: new Date(editing.startAt), end: new Date(editing.endAt), allDay: editing.allDay } : (state as { when: When }).when,
  );
  const [color, setColor] = useState((editing?.color ?? null) as EventColor | null);
  const [listId, setListId] = useState<string | null>(null);
  const [audience, setAudience] = useState({ everyone: editing?.everyone ?? true, attendeeIds: editing?.attendeeIds ?? [] });
  const valid = !!title.trim() && when.end > when.start;
  const ids = { title: useId(), description: useId() };

  const submit = () => {
    if (!valid) return;
    const fields = { title: title.trim(), description: description.trim() || null, startAt: when.start, endAt: when.end, allDay: when.allDay, color, ...audience };
    if (editing) update.mutate({ id: editing.id, patch: fields });
    else create.mutate({ ...fields, spaceId, listId: (listId ?? plannerList?.id) || null });
    onClose();
  };

  const place = editing?.task?.project && [editing.task.project.folderName, editing.task.project.name].filter(Boolean).join(" › ");

  return (
    <Modal title={editing ? "Block" : `New block · ${space?.emoji ?? ""} ${space?.name ?? ""}`} onClose={onClose} className="max-w-lg">
      <form
        className="space-y-5 px-5 pb-5 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div>
          <Label htmlFor={ids.title}>Title</Label>
          <Input id={ids.title} data-autofocus placeholder="e.g. Photo shoot" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 text-base" />
        </div>
        <WhenEditor value={when} onChange={setWhen} />
        {editing ? (
          editing.task && (
            <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: editing.task.project?.color ?? space?.color }} aria-hidden />
              <p className={cn("min-w-0 flex-1 truncate text-sm", editing.task.status === "DONE" && "text-muted line-through")}>
                Task in <strong>{place ?? "no list"}</strong>
              </p>
              <Button
                type="button"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  onClose();
                  openTask(editing.task!.id);
                }}
              >
                Open <ArrowUpRight className="size-3.5" />
              </Button>
            </div>
          )
        ) : (
          <ListPicker spaceId={spaceId} value={listId ?? plannerList?.id ?? ""} onChange={setListId} />
        )}
        <AudiencePicker spaceId={spaceId} {...audience} onChange={setAudience} />
        <div>
          <Label htmlFor={ids.description}>Notes</Label>
          <textarea
            id={ids.description}
            rows={3}
            maxLength={10_000}
            placeholder="Details, links…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="block max-h-60 min-h-20 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-relaxed placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <ColorPicker value={color} onChange={setColor} autoColor={space?.color ?? "#6366f1"} autoLabel="Space color" />
        {editing?.createdBy && <p className="text-xs text-muted">Added by {editing.createdBy.name}</p>}
        <div className="flex items-center gap-2 border-t border-border pt-4">
          {editing && (
            <Button
              type="button"
              variant="ghost"
              className="text-danger"
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Remove “${editing.title}” from the calendar?`,
                  message: "It's taken off everyone's calendar. The task stays in its list.",
                  confirmLabel: "Remove",
                  danger: true,
                });
                if (!ok) return;
                remove.mutate(editing.id);
                onClose();
              }}
            >
              <Trash2 className="size-4" /> Remove
            </Button>
          )}
          <Button type="button" variant="ghost" className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid}>
            {editing ? "Save" : "Add"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
