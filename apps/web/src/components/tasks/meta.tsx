import { Flag } from "lucide-react";
import type { Priority, TaskStatus } from "@orbit/shared";
import { cn } from "@/lib/cn";

export const PRIORITY_META: Record<Priority, { label: string; className: string }> = {
  URGENT: { label: "Urgent", className: "text-red-500" },
  HIGH: { label: "High", className: "text-orange-500" },
  MEDIUM: { label: "Medium", className: "text-sky-500" },
  LOW: { label: "Low", className: "text-muted" },
};

export const STATUS_META: Record<TaskStatus, { label: string }> = {
  TODO: { label: "To do" },
  IN_PROGRESS: { label: "In progress" },
  DONE: { label: "Done" },
  CANCELLED: { label: "Cancelled" },
};

export function PriorityFlag({ priority, showMedium = false }: { priority: Priority; showMedium?: boolean }) {
  if (priority === "LOW" || (priority === "MEDIUM" && !showMedium)) return null;
  const meta = PRIORITY_META[priority];
  return (
    <span title={`${meta.label} priority`} className={cn("inline-flex", meta.className)}>
      <Flag className="size-3.5" fill="currentColor" />
    </span>
  );
}

export function ProjectTag({ project }: { project: { name: string; color: string } | null }) {
  if (!project) return null;
  return (
    <span className="inline-flex max-w-40 items-center gap-1.5 truncate text-xs text-muted">
      <span className="size-2 shrink-0 rounded-full" style={{ background: project.color }} />
      <span className="truncate">{project.name}</span>
    </span>
  );
}
