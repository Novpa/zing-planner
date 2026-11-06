"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Priority, TaskDTO } from "@orbit/shared";
import { cn } from "@/lib/cn";
import { isOverdue } from "./due-label";
import { TaskRow } from "./task-row";

export type GroupBy = "due" | "project";

const PRIORITY_RANK: Record<Priority, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

function byDueThenPriority(a: TaskDTO, b: TaskDTO) {
  const da = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
  const db = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
  return da - db || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.position - b.position;
}

function dueBucket(task: TaskDTO, now: Date): string {
  if (!task.dueAt) return "No date";
  if (isOverdue(task, now)) return "Overdue";
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date(task.dueAt)) - day(now)) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff < 7) return "Next 7 days";
  return "Later";
}

const DUE_ORDER = ["Overdue", "Today", "Tomorrow", "Next 7 days", "Later", "No date"];

function groupTasks(tasks: TaskDTO[], groupBy: GroupBy) {
  const now = new Date();
  const groups = new Map<string, { label: string; color?: string; tasks: TaskDTO[] }>();
  for (const t of [...tasks].sort(byDueThenPriority)) {
    const key = groupBy === "due" ? dueBucket(t, now) : (t.project?.id ?? "none");
    if (!groups.has(key)) {
      groups.set(key, groupBy === "due" ? { label: key, tasks: [] } : { label: t.project?.name ?? "No project", color: t.project?.color, tasks: [] });
    }
    groups.get(key)!.tasks.push(t);
  }
  const entries = [...groups.entries()];
  if (groupBy === "due") entries.sort(([a], [b]) => DUE_ORDER.indexOf(a) - DUE_ORDER.indexOf(b));
  else entries.sort(([a, x], [b, y]) => (a === "none" ? 1 : b === "none" ? -1 : x.label.localeCompare(y.label)));
  return entries;
}

function Group({
  label,
  color,
  tasks,
  groupBy,
  danger,
  defaultCollapsed = false,
}: {
  label: string;
  color?: string;
  tasks: TaskDTO[];
  groupBy: GroupBy;
  danger?: boolean;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return (
    <section>
      <button onClick={() => setCollapsed((c) => !c)} className="mb-1 flex items-center gap-1.5 px-1 py-1 text-sm font-medium">
        <ChevronRight className={cn("size-4 text-muted transition-transform", !collapsed && "rotate-90")} />
        {color && <span className="size-2.5 rounded-full" style={{ background: color }} />}
        <span className={cn(danger && "text-danger")}>{label}</span>
        <span className="font-normal text-muted">{tasks.length}</span>
      </button>
      {!collapsed && (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} showProject={groupBy !== "project"} />
          ))}
        </div>
      )}
    </section>
  );
}

export function TaskList({ tasks, groupBy }: { tasks: TaskDTO[]; groupBy: GroupBy }) {
  const open = tasks.filter((t) => t.status !== "DONE" && t.status !== "CANCELLED");
  const done = tasks.filter((t) => t.status === "DONE").sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));

  return (
    <div className="space-y-5">
      {groupTasks(open, groupBy).map(([key, g]) => (
        <Group key={key} {...g} groupBy={groupBy} danger={groupBy === "due" && key === "Overdue"} />
      ))}
      {done.length > 0 && <Group label="Completed" tasks={done} groupBy={groupBy} defaultCollapsed />}
    </div>
  );
}
