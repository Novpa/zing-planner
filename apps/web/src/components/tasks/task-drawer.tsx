"use client";

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { ChevronLeft, Trash2, X } from "lucide-react";
import { PRIORITIES, TASK_STATUSES, type TaskDetailDTO, type UpdateTaskInput } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useCreateTask, useDeleteTask, useProjects, useTask, useUpdateTask } from "@/lib/tasks";
import { useUsers } from "@/lib/users";
import { formatMinutes, parseDuration } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { confirmDialog } from "@/lib/confirm";
import { Avatar, Button } from "@/components/ui";
import { PRIORITY_META, STATUS_META } from "./meta";
import { StatusCheckbox } from "./status-checkbox";
import { useOpenTask } from "./use-open-task";
import { TaskTimeSection } from "@/components/time/task-time-section";

const fieldClass =
  "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm hover:border-border focus:border-accent focus:outline-none disabled:opacity-60";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-2">
      <span className="text-sm text-muted">{label}</span>
      {children}
    </div>
  );
}

function AutoTextarea({
  value,
  onCommit,
  className,
  placeholder,
  singleLine,
}: {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  placeholder?: string;
  singleLine?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(singleLine ? e.target.value.replace(/\n/g, "") : e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (singleLine && e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
          e.stopPropagation();
        }
      }}
      className={cn("w-full resize-none rounded-md bg-transparent px-2 py-1 focus:outline-none focus:ring-2 focus:ring-accent/20", className)}
    />
  );
}

const toDateInput = (iso: string | null) => (iso ? format(new Date(iso), "yyyy-MM-dd") : "");
const toTimeInput = (iso: string | null, hasTime: boolean) => (iso && hasTime ? format(new Date(iso), "HH:mm") : "");

function DueEditor({ task, onChange }: { task: TaskDetailDTO; onChange: (p: UpdateTaskInput) => void }) {
  const date = toDateInput(task.dueAt);
  const time = toTimeInput(task.dueAt, task.dueHasTime);

  function commit(nextDate: string, nextTime: string) {
    if (!nextDate) return onChange({ dueAt: null, dueHasTime: false });
    const [y, m, d] = nextDate.split("-").map(Number);
    const [hh, mm] = nextTime ? nextTime.split(":").map(Number) : [0, 0];
    onChange({ dueAt: new Date(y, m - 1, d, hh, mm), dueHasTime: !!nextTime });
  }

  return (
    <div className="flex items-center gap-1">
      <input type="date" value={date} onChange={(e) => commit(e.target.value, time)} className={cn(fieldClass, "w-auto")} />
      {date && (
        <>
          <input type="time" value={time} onChange={(e) => commit(date, e.target.value)} className={cn(fieldClass, "w-auto")} />
          <button onClick={() => commit("", "")} className="rounded p-1 text-muted hover:text-foreground" aria-label="Clear due date">
            <X className="size-3.5" />
          </button>
        </>
      )}
    </div>
  );
}

function EstimateEditor({ value, onChange }: { value: number | null; onChange: (min: number | null) => void }) {
  const display = value ? formatMinutes(value) : "";
  const [draft, setDraft] = useState(display);
  useEffect(() => setDraft(display), [display]);
  return (
    <input
      value={draft}
      placeholder="e.g. 1h 30m"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const min = parseDuration(draft);
        if (!draft.trim()) onChange(null);
        else if (min) onChange(min);
        else setDraft(display); // invalid: revert
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={fieldClass}
    />
  );
}

function Subtasks({ task }: { task: TaskDetailDTO }) {
  const create = useCreateTask();
  const update = useUpdateTask();
  const { openTask } = useOpenTask();
  const [title, setTitle] = useState("");

  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
        Subtasks
        {task.subtasks.length > 0 && (
          <span className="text-xs font-normal text-muted">
            {task.subtaskCount.done}/{task.subtaskCount.total}
          </span>
        )}
      </h3>
      {task.subtasks.length > 0 && (
        <div className="mb-1 h-1 overflow-hidden rounded-full bg-border">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${(task.subtaskCount.done / task.subtaskCount.total) * 100}%` }}
          />
        </div>
      )}
      <ul>
        {task.subtasks.map((s) => (
          <li key={s.id} className="group flex items-center gap-2.5 rounded-md px-1 py-1.5 hover:bg-foreground/[0.03]">
            <StatusCheckbox
              size="sm"
              status={s.status}
              priority={s.priority}
              onToggle={() => update.mutate({ id: s.id, patch: { status: s.status === "DONE" ? "TODO" : "DONE" } })}
            />
            <button onClick={() => openTask(s.id)} className={cn("flex-1 truncate text-left text-sm", s.status === "DONE" && "text-muted line-through")}>
              {s.title}
            </button>
            {s.assignee && s.assignee.id !== task.assigneeId && <Avatar name={s.assignee.name} color={s.assignee.avatarColor} size={18} />}
          </li>
        ))}
      </ul>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && title.trim()) {
            create.mutate({ title: title.trim(), parentId: task.id, assigneeId: task.assigneeId });
            setTitle("");
          }
        }}
        placeholder="+ Add subtask"
        className="mt-1 h-8 w-full rounded-md bg-transparent px-1 text-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/20"
      />
    </section>
  );
}

function TaskEditor({ task }: { task: TaskDetailDTO }) {
  const { data: me } = useMe();
  const { data: projects = [] } = useProjects();
  const { data: users = [] } = useUsers();
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const { openTask } = useOpenTask();
  const patch = (p: UpdateTaskInput) => update.mutate({ id: task.id, patch: p });
  const creator = users.find((u) => u.id === task.creatorId);
  const canDelete = me && (me.role !== "MEMBER" || me.id === task.creatorId);

  return (
    <div className="space-y-6">
      {task.parentId && (
        <button onClick={() => openTask(task.parentId)} className="-mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-foreground">
          <ChevronLeft className="size-3.5" /> Back to parent task
        </button>
      )}
      <div className="flex items-start gap-2">
        <div className="pt-2">
          <StatusCheckbox status={task.status} priority={task.priority} onToggle={() => patch({ status: task.status === "DONE" ? "TODO" : "DONE" })} />
        </div>
        <AutoTextarea
          singleLine
          value={task.title}
          onCommit={(title) => title.trim() && patch({ title: title.trim() })}
          className={cn("text-lg font-semibold", task.status === "DONE" && "text-muted line-through")}
        />
      </div>

      <div className="space-y-1">
        <Field label="Status">
          <select value={task.status} onChange={(e) => patch({ status: e.target.value as TaskDetailDTO["status"] })} className={fieldClass}>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select
            value={task.priority}
            onChange={(e) => patch({ priority: e.target.value as TaskDetailDTO["priority"] })}
            className={cn(fieldClass, PRIORITY_META[task.priority].className)}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_META[p].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Due">
          <DueEditor task={task} onChange={patch} />
        </Field>
        <Field label="Estimate">
          <EstimateEditor value={task.estimateMin} onChange={(estimateMin) => patch({ estimateMin })} />
        </Field>
        <Field label="Assignee">
          <select value={task.assigneeId ?? ""} onChange={(e) => patch({ assigneeId: e.target.value || null })} className={fieldClass}>
            <option value="">Unassigned</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
                {u.id === me?.id ? " (you)" : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Project">
          <select
            value={task.projectId ?? ""}
            disabled={!!task.parentId}
            title={task.parentId ? "Subtasks follow their parent's project" : undefined}
            onChange={(e) => patch({ projectId: e.target.value || null })}
            className={fieldClass}
          >
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <section>
        <h3 className="mb-1 text-sm font-medium">Description</h3>
        <AutoTextarea
          value={task.description ?? ""}
          placeholder="Add notes, links, or context…"
          onCommit={(description) => patch({ description: description || null })}
          className="min-h-20 text-sm leading-relaxed"
        />
      </section>

      {!task.parentId && <Subtasks task={task} />}

      <TaskTimeSection task={task} />

      <footer className="flex items-center justify-between border-t border-border pt-4 text-xs text-muted">
        <span>
          Created {creator ? `by ${creator.name} ` : ""}
          {format(new Date(task.createdAt), "MMM d, yyyy")}
          {task.completedAt && ` · Done ${format(new Date(task.completedAt), "MMM d, h:mm a")}`}
        </span>
        {canDelete && (
          <Button
            variant="ghost"
            className="h-7 px-2 text-muted hover:text-danger"
            onClick={async () => {
              if (!(await confirmDialog({ title: `Delete “${task.title}”${task.subtasks.length ? " and its subtasks" : ""}?`, confirmLabel: "Delete", danger: true }))) return;
              remove.mutate(task.id);
              openTask(task.parentId);
            }}
          >
            <Trash2 className="size-3.5" /> Delete
          </Button>
        )}
      </footer>
    </div>
  );
}

export function TaskDrawer() {
  const { openTaskId, openTask } = useOpenTask();
  const { data: task, isLoading, error } = useTask(openTaskId);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!openTaskId) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === "Escape" && !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) openTask(null);
    };
    // Clicking outside closes the drawer. Dialogs and the assistant panel sit above it and don't count,
    // and clicking another task row simply opens that task instead.
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target || panel.current?.contains(target)) return;
      if (target.closest('[role="dialog"], [aria-label="Zing Planner assistant"]')) return;
      openTask(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [openTaskId, openTask]);

  if (!openTaskId) return null;

  return (
    <aside
      ref={panel}
      className="fixed inset-y-0 right-0 z-40 flex w-[460px] max-w-full flex-col border-l border-border bg-surface shadow-2xl animate-slide-in"
      aria-label="Task details"
    >
      <div className="flex h-12 shrink-0 items-center justify-end border-b border-border px-3">
        <button onClick={() => openTask(null)} className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-5">
        {isLoading && (
          <div className="space-y-3">
            <div className="h-7 w-3/4 animate-pulse rounded bg-foreground/5" />
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="h-8 animate-pulse rounded bg-foreground/5" />
            ))}
          </div>
        )}
        {error && <p className="text-sm text-muted">This task doesn&apos;t exist or you don&apos;t have access to it.</p>}
        {task && <TaskEditor key={task.id} task={task} />}
      </div>
    </aside>
  );
}
