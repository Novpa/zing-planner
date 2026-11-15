"use client";

import { AlignLeft, CalendarCheck2, ListChecks, Timer } from "lucide-react";
import type { TaskDTO } from "@orbit/shared";
import { isPendingTask, useUpdateTask } from "@/lib/tasks";
import { TASK_DRAG_TYPE } from "@/lib/spaces";
import { formatDue, formatMinutes } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui";
import { DueLabel } from "./due-label";
import { PriorityFlag, ProjectTag } from "./meta";
import { StatusCheckbox } from "./status-checkbox";
import { useOpenTask } from "./use-open-task";
import { TaskTimerButton } from "@/components/time/task-timer-button";

export function TaskRow({ task, showProject = true }: { task: TaskDTO; showProject?: boolean }) {
  const update = useUpdateTask();
  const { openTask, openTaskId } = useOpenTask();
  const done = task.status === "DONE";
  const pending = isPendingTask(task); // still saving: shown, but not clickable yet

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => !pending && openTask(task.id)}
      onKeyDown={(e) => e.key === "Enter" && !pending && openTask(task.id)}
      aria-busy={pending || undefined}
      // Lets the row be dragged onto a calendar (see useTaskDraggable).
      data-task-id={task.id}
      data-task-title={task.title}
      data-task-duration={task.estimateMin ?? 60}
      // …or onto a list in the sidebar. Inside a calendar drag area the calendar's own drag wins.
      draggable={!pending}
      onDragStart={(e) => {
        if (e.currentTarget.closest("[data-calendar-drag]")) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      className={cn(
        "group flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-foreground/[0.03]",
        pending && "pointer-events-none opacity-60",
        openTaskId === task.id && "bg-accent/5",
      )}
    >
      <StatusCheckbox
        status={task.status}
        priority={task.priority}
        onToggle={() => update.mutate({ id: task.id, patch: { status: done ? "TODO" : "DONE" } })}
      />
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm", done && "text-muted line-through")}>{task.title}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 empty:hidden">
          <DueLabel task={task} />
          {task.nextBlock && !done && (
            <span className="inline-flex items-center gap-1 text-xs text-accent" title="Scheduled on your calendar">
              <CalendarCheck2 className="size-3.5" />
              {formatDue(new Date(task.nextBlock.startAt), true)}
            </span>
          )}
          {task.subtaskCount.total > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <ListChecks className="size-3.5" />
              {task.subtaskCount.done}/{task.subtaskCount.total}
            </span>
          )}
          {(task.estimateMin || task.trackedMin > 0) && (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-xs text-muted",
                task.estimateMin && task.trackedMin > task.estimateMin && "text-orange-500",
              )}
              title={task.trackedMin ? "Tracked / estimate" : "Estimate"}
            >
              <Timer className="size-3.5" />
              {task.trackedMin > 0 && `${formatMinutes(task.trackedMin)}${task.estimateMin ? " / " : ""}`}
              {task.estimateMin && formatMinutes(task.estimateMin)}
            </span>
          )}
          {showProject && <ProjectTag project={task.project} />}
          {task.description?.trim() && (
            <span className="inline-flex min-w-0 max-w-xs items-center gap-1 text-xs text-muted" title={task.description}>
              <AlignLeft className="size-3.5 shrink-0" aria-label="Has a description" />
              <span className="truncate">{task.description.trim().split("\n")[0]}</span>
            </span>
          )}
        </div>
      </div>
      {!done && <TaskTimerButton taskId={task.id} />}
      <PriorityFlag priority={task.priority} />
      {task.assignee && <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size={22} />}
    </div>
  );
}
