"use client";

import { Fragment } from "react";
import { parseMessageBody } from "@orbit/shared";
import { useTask, useUpdateTask } from "@/lib/tasks";
import { cn } from "@/lib/cn";
import { ProjectTag } from "@/components/tasks/meta";
import { StatusCheckbox } from "@/components/tasks/status-checkbox";
import { useOpenTask } from "@/components/tasks/use-open-task";

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;

/** Orbit task links (…?task=<id>) become live task cards. */
export function taskIdsIn(body: string): string[] {
  const ids = new Set<string>();
  for (const [url] of body.matchAll(URL_RE)) {
    try {
      const u = new URL(url);
      const id = u.searchParams.get("task");
      if (id && u.origin === window.location.origin) ids.add(id);
    } catch {
      /* not a URL */
    }
  }
  return [...ids];
}

function Linkified({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-accent underline-offset-2 hover:underline">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

export function MessageBody({ body, meId }: { body: string; meId?: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {parseMessageBody(body).map((part, i) =>
        part.type === "mention" ? (
          <span
            key={i}
            className={cn("rounded px-1 font-medium", part.userId === meId ? "bg-warning/25 text-foreground" : "bg-accent/15 text-accent")}
          >
            @{part.name}
          </span>
        ) : (
          <Linkified key={i} text={part.text} />
        ),
      )}
    </p>
  );
}

/** A compact, live card for a task linked in chat. Hidden if the viewer can't see the task. */
export function TaskLinkCard({ taskId }: { taskId: string }) {
  const { data: task, isError } = useTask(taskId);
  const update = useUpdateTask();
  const { openTask } = useOpenTask();
  if (isError) return null;
  if (!task) return <div className="mt-1.5 h-12 w-72 animate-pulse rounded-lg bg-foreground/5" />;
  // A focusable container (not a <button>) so the checkbox inside can be its own button.
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openTask(task.id)}
      onKeyDown={(e) => e.key === "Enter" && openTask(task.id)}
      className="mt-1.5 flex w-full max-w-sm cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2 text-left hover:border-accent/50"
    >
      <StatusCheckbox
        status={task.status}
        priority={task.priority}
        size="sm"
        onToggle={() => update.mutate({ id: task.id, patch: { status: task.status === "DONE" ? "TODO" : "DONE" } })}
      />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-sm font-medium", task.status === "DONE" && "text-muted line-through")}>{task.title}</span>
        <ProjectTag project={task.project} />
      </span>
    </div>
  );
}
