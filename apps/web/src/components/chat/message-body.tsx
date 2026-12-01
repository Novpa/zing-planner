"use client";

import { Fragment } from "react";
import Link from "next/link";
import { Film, Video } from "lucide-react";
import { parseMessageBody } from "@orbit/shared";
import { useTask, useUpdateTask } from "@/lib/tasks";
import { useCall } from "@/lib/calls";
import { cn } from "@/lib/cn";
import { ProjectTag } from "@/components/tasks/meta";
import { StatusCheckbox } from "@/components/tasks/status-checkbox";
import { useOpenTask } from "@/components/tasks/use-open-task";

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;

/** Zing Planner task links (…?task=<id>) become live task cards. */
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

/** Zing Planner call links (/calls/<id>) become live call cards. */
export function callIdsIn(body: string): string[] {
  const ids = new Set<string>();
  for (const [url] of body.matchAll(URL_RE)) {
    try {
      const u = new URL(url);
      const m = u.pathname.match(/^\/calls\/([\w-]+)$/);
      if (m && u.origin === window.location.origin) ids.add(m[1]);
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

/** Shows whether a call is still going (with a Join button) or how long it lasted and its recordings. */
export function CallLinkCard({ callId }: { callId: string }) {
  const { data: call, isError } = useCall(callId);
  if (isError) return null;
  if (!call) return <div className="mt-1.5 h-14 w-72 animate-pulse rounded-lg bg-foreground/5" />;
  const live = !call.endedAt;
  const minutes = call.endedAt ? Math.max(1, Math.round((new Date(call.endedAt).getTime() - new Date(call.startedAt).getTime()) / 60_000)) : 0;
  return (
    <Link
      href={`/calls/${call.id}`}
      className={cn(
        "mt-1.5 flex w-full max-w-sm items-center gap-3 rounded-lg border bg-background px-3 py-2.5 hover:border-accent/50",
        live ? "border-emerald-500/50" : "border-border",
      )}
    >
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", live ? "bg-emerald-600 text-white" : "bg-foreground/5 text-muted")}>
        <Video className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{live ? "Video call in progress" : "Video call ended"}</span>
        <span className="block truncate text-xs text-muted">
          {live
            ? call.participants.length
              ? `${call.participants.map((p) => p.name.split(" ")[0]).join(", ")} in the call`
              : "Waiting for people to join"
            : `${minutes} min`}
          {call.recordings.length > 0 && (
            <>
              {" · "}
              <Film className="inline size-3" /> {call.recordings.length} recording{call.recordings.length === 1 ? "" : "s"}
            </>
          )}
        </span>
      </span>
      {live && <span className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white">Join</span>}
    </Link>
  );
}
