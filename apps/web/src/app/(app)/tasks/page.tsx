"use client";

import { useEffect, useState } from "react";
import { CheckSquare, Columns3, List, Plus, Search } from "lucide-react";
import { useMe } from "@/lib/auth";
import { useProjects, useTasks } from "@/lib/tasks";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/cn";
import { Button, EmptyState } from "@/components/ui";
import { Kanban } from "@/components/tasks/kanban";
import { NewProjectDialog } from "@/components/tasks/new-project-dialog";
import { QuickAddInput } from "@/components/tasks/quick-add";
import { TaskList, type GroupBy } from "@/components/tasks/task-list";

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors",
            value === o.value ? "bg-foreground/[0.07] font-medium" : "text-muted hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function TasksPage() {
  const { data: me } = useMe();
  const { data: projects = [] } = useProjects();
  const [view, setView] = useUrlState<"list" | "board">("view", "list");
  const [scope, setScope] = useUrlState<"mine" | "all">("scope", "mine");
  const [projectId, setProjectId] = useUrlState<string>("project", "");
  const [groupBy, setGroupBy] = useUrlState<GroupBy>("group", "due");
  const [q, setQ] = useUrlState<string>("q", "");
  const [search, setSearch] = useState(q);
  const [showNewProject, setShowNewProject] = useState(false);
  const canManageProjects = me?.role === "ADMIN" || me?.role === "MANAGER";

  // Debounce search into the URL.
  useEffect(() => {
    const t = setTimeout(() => search !== q && setQ(search), 250);
    return () => clearTimeout(t);
  }, [search, q, setQ]);

  const { data: tasks, isLoading } = useTasks({
    assigneeId: scope === "mine" ? "me" : undefined,
    projectId: projectId || undefined,
    status: "TODO,IN_PROGRESS,DONE",
    q: q || undefined,
  });

  const filtered = !!(projectId || q);

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Tasks</h1>
        <div className="flex items-center gap-2">
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "list", label: <><List className="size-4" /> List</> },
              { value: "board", label: <><Columns3 className="size-4" /> Board</> },
            ]}
          />
          {canManageProjects && (
            <Button variant="outline" onClick={() => setShowNewProject(true)}>
              <Plus className="size-4" /> Project
            </Button>
          )}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: "mine", label: "My tasks" },
            { value: "all", label: me?.role === "MEMBER" ? "Shared with me" : "Everyone" },
          ]}
        />
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-8 rounded-lg border border-border bg-surface px-2 text-sm"
          aria-label="Filter by project"
        >
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.openTaskCount})
            </option>
          ))}
          <option value="none">No project</option>
        </select>
        {view === "list" && (
          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} className="h-8 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Group by">
            <option value="due">Group by due date</option>
            <option value="project">Group by project</option>
          </select>
        )}
        <div className="relative ml-auto w-full sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks"
            className="h-8 w-full rounded-lg border border-border bg-surface pl-8 pr-2 text-sm placeholder:text-muted focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      <QuickAddInput className="mb-6" defaults={projectId && projectId !== "none" ? { projectId } : undefined} />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-foreground/[0.04]" />
          ))}
        </div>
      ) : !tasks?.length ? (
        <EmptyState icon={<CheckSquare className="size-8" />} title={filtered ? "No matching tasks" : "Nothing here yet"}>
          {filtered ? "Try a different search or project." : "Add your first task above, or press N anywhere."}
        </EmptyState>
      ) : view === "board" ? (
        <Kanban tasks={tasks} />
      ) : (
        <TaskList tasks={tasks} groupBy={groupBy} />
      )}

      {showNewProject && (
        <NewProjectDialog
          onClose={() => setShowNewProject(false)}
          onCreated={(id) => {
            setShowNewProject(false);
            setProjectId(id);
          }}
        />
      )}
    </div>
  );
}
