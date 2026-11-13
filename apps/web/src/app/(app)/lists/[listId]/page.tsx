"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Archive, CalendarClock, CheckSquare, Columns3, List, Pencil } from "lucide-react";
import type { PublicUser, TaskDTO } from "@orbit/shared";
import { confetti } from "@/lib/celebrate";
import { findList, placeLabel, useList, useSpaces } from "@/lib/spaces";
import { useTasks } from "@/lib/tasks";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/cn";
import { Avatar, Button, EmptyState } from "@/components/ui";
import { ItemDialog } from "@/components/spaces/item-dialog";
import { ItemIcon, ProgressRing } from "@/components/spaces/ui";
import { Kanban } from "@/components/tasks/kanban";
import { QuickAddInput } from "@/components/tasks/quick-add";
import { TaskList } from "@/components/tasks/task-list";
import { BoardSkeleton, ListHeaderSkeleton, TaskListSkeleton } from "@/components/skeletons";

function dueThisWeek(tasks: TaskDTO[]) {
  const now = Date.now();
  const week = now + 7 * 86_400_000;
  return tasks.filter((t) => t.status !== "DONE" && t.dueAt && new Date(t.dueAt).getTime() <= week).length;
}

export default function ListPage() {
  const { listId } = useParams<{ listId: string }>();
  const { data: list, error } = useList(listId);
  const { data: spaces = [] } = useSpaces();
  const { data: tasks, isLoading } = useTasks({ projectId: listId, status: "TODO,IN_PROGRESS,DONE" });
  const [view, setView] = useUrlState<"list" | "board">("view", "list");
  const [editing, setEditing] = useState(false);
  const router = useRouter();
  const place = findList(spaces, listId);

  const top = useMemo(() => (tasks ?? []).filter((t) => !t.parentId), [tasks]);
  const done = top.filter((t) => t.status === "DONE").length;
  const open = top.length - done;
  const people = useMemo(() => {
    const seen = new Map<string, PublicUser>();
    for (const t of top) if (t.assignee && t.status !== "DONE") seen.set(t.assignee.id, t.assignee);
    return [...seen.values()];
  }, [top]);

  // Confetti the moment the last open task is ticked (not when opening an already-finished list).
  const complete = top.length > 0 && open === 0;
  const wasComplete = useRef<boolean | null>(null);
  useEffect(() => {
    if (!tasks) return;
    if (wasComplete.current === false && complete) confetti();
    wasComplete.current = complete;
  }, [complete, tasks]);

  if (error) {
    return (
      <div className="mx-auto max-w-md space-y-2 py-16 text-center">
        <h1 className="text-lg font-semibold">List not found</h1>
        <p className="text-sm text-muted">It may be in a private space, or it was deleted.</p>
        <Link href="/spaces" className="text-sm text-accent hover:underline">
          All spaces
        </Link>
      </div>
    );
  }
  if (!list)
    return (
      <div className="mx-auto max-w-6xl">
        <ListHeaderSkeleton />
        <TaskListSkeleton groups={1} />
      </div>
    );

  const color = list.color;
  return (
    <div className="mx-auto max-w-6xl">
      {place && (
        <nav aria-label="Breadcrumb" className="mb-3 flex items-center gap-1 text-sm text-muted">
          <Link href={`/spaces/${place.space.id}`} className="hover:text-foreground">
            {place.space.emoji} {place.space.name}
          </Link>
          {place.folder && (
            <>
              <span aria-hidden>›</span>
              <span>
                {place.folder.emoji} {place.folder.name}
              </span>
            </>
          )}
        </nav>
      )}

      <header className="relative mb-6 overflow-hidden rounded-3xl border border-border p-6 text-foreground" style={{ background: `linear-gradient(135deg, ${color}40, ${color}0d 55%, transparent)` }}>
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-2xl shadow-sm" style={{ background: `${color}30` }}>
            <ItemIcon emoji={list.emoji} color={color} size="lg" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
              <span className="truncate">{list.name}</span>
              {list.archived && (
                <span className="inline-flex items-center gap-1 rounded-full bg-foreground/10 px-2 py-0.5 text-xs font-medium">
                  <Archive className="size-3" /> Archived
                </span>
              )}
            </h1>
            {list.description && <p className="mt-1 max-w-2xl text-sm text-muted">{list.description}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              <span className="inline-flex items-center gap-2">
                <ProgressRing value={top.length ? done / top.length : null} size={34} stroke={4} color={color} />
                <span>
                  <span className="block text-base font-semibold leading-none">{top.length ? `${Math.round((done / top.length) * 100)}%` : "—"}</span>
                  <span className="text-xs text-muted">{top.length ? `${open} to do · ${done} done` : "no tasks yet"}</span>
                </span>
              </span>
              {dueThisWeek(top) > 0 && (
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <CalendarClock className="size-4" /> {dueThisWeek(top)} due this week
                </span>
              )}
              {people.length > 0 && (
                <span className="inline-flex items-center gap-2 text-muted" aria-label={`Working on it: ${people.map((p) => p.name).join(", ")}`}>
                  <span className="flex -space-x-1.5">
                    {people.slice(0, 6).map((p) => (
                      <span key={p.id} className="rounded-full ring-2 ring-surface" title={p.name}>
                        <Avatar name={p.name} color={p.avatarColor} size={22} />
                      </span>
                    ))}
                  </span>
                  {people.length === 1 ? people[0].name.split(" ")[0] : `${people.length} people`}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
              {(
                [
                  { value: "list", label: "List", icon: List },
                  { value: "board", label: "Board", icon: Columns3 },
                ] as const
              ).map((o) => (
                <button key={o.value} onClick={() => setView(o.value)} aria-pressed={view === o.value} className={cn("inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm md:h-7", view === o.value ? "bg-foreground/[0.07] font-medium" : "text-muted hover:text-foreground")}>
                  <o.icon className="size-4" /> {o.label}
                </button>
              ))}
            </div>
            <Button variant="outline" className="h-11 md:h-9" onClick={() => setEditing(true)}>
              <Pencil className="size-4" /> Edit
            </Button>
          </div>
        </div>
        {complete && (
          <p role="status" className="mt-4 rounded-xl bg-surface/70 px-3 py-2 text-sm font-medium backdrop-blur">
            🎉 Everything in this list is done. Nice work!
          </p>
        )}
      </header>

      {!list.archived && <QuickAddInput className="mb-6" defaults={{ projectId: list.id }} placeholder={`Add a task to ${list.name}… try “Draft post tomorrow 3pm 1h @name”`} />}

      {isLoading ? (
        view === "board" ? <BoardSkeleton /> : <TaskListSkeleton groups={1} />
      ) : !tasks?.length ? (
        <EmptyState icon={<CheckSquare className="size-8" />} title="Nothing here yet">
          Add the first task above. Drag tasks from other lists onto this list in the sidebar to move them here.
        </EmptyState>
      ) : view === "board" ? (
        <Kanban tasks={tasks} />
      ) : (
        <TaskList tasks={tasks} groupBy="due" />
      )}

      {editing && <ItemDialog state={{ kind: "list", mode: "edit", list }} onClose={() => setEditing(false)} onDeleted={() => router.push(place ? `/spaces/${place.space.id}` : "/spaces")} />}
      {place && <span className="sr-only">{placeLabel(place)}</span>}
    </div>
  );
}
