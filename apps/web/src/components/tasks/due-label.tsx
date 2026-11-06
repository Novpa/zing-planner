import { CalendarClock } from "lucide-react";
import type { TaskDTO } from "@orbit/shared";
import { formatDue } from "@/lib/quick-add";
import { cn } from "@/lib/cn";

export function isOverdue(task: Pick<TaskDTO, "dueAt" | "dueHasTime" | "status">, now = new Date()) {
  if (!task.dueAt || task.status === "DONE" || task.status === "CANCELLED") return false;
  const due = new Date(task.dueAt);
  if (task.dueHasTime) return due < now;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return due < today;
}

export function DueLabel({ task, className }: { task: TaskDTO; className?: string }) {
  if (!task.dueAt) return null;
  const overdue = isOverdue(task);
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", overdue ? "font-medium text-danger" : "text-muted", className)}>
      <CalendarClock className="size-3.5" />
      {formatDue(new Date(task.dueAt), task.dueHasTime)}
    </span>
  );
}
