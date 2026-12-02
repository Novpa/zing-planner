"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CreateProjectInput,
  CreateTaskInput,
  EventDTO,
  ListTasksQuery,
  ProjectDTO,
  PublicUser,
  SpaceDTO,
  TaskDetailDTO,
  TaskDTO,
  UpdateTaskInput,
} from "@orbit/shared";
import { api } from "./api";

type TaskFilters = Partial<Record<keyof ListTasksQuery, string>>;

const toQueryString = (filters: TaskFilters) => {
  const params = new URLSearchParams(Object.entries(filters).filter((e): e is [string, string] => !!e[1]));
  const s = params.toString();
  return s ? `?${s}` : "";
};

export function useProjects() {
  return useQuery({
    queryKey: ["projects"],
    queryFn: () => api<{ projects: ProjectDTO[] }>("/projects").then((r) => r.projects),
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProjectInput) => api<{ project: ProjectDTO }>("/projects", { method: "POST", json: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects"] }),
  });
}

export function useTasks(filters: TaskFilters = {}) {
  return useQuery({
    queryKey: ["tasks", filters],
    queryFn: () => api<{ tasks: TaskDTO[] }>(`/tasks${toQueryString(filters)}`).then((r) => r.tasks),
  });
}

export function useTask(id: string | null) {
  return useQuery({
    queryKey: ["task", id],
    queryFn: () => api<{ task: TaskDetailDTO }>(`/tasks/${id}`).then((r) => r.task),
    enabled: !!id,
  });
}

function invalidateTaskData(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ["tasks"] });
  qc.invalidateQueries({ queryKey: ["task"] });
  qc.invalidateQueries({ queryKey: ["projects"] });
}

/** Placeholder tasks shown while the server saves them (see useCreateTask). */
export const isPendingTask = (t: Pick<TaskDTO, "id">) => t.id.startsWith("temp-");

/** Would a task list fetched with `filters` include this task? Used to place an optimistic task. */
function matchesFilters(task: TaskDTO, filters: TaskFilters | undefined, meId: string | undefined) {
  if (!filters) return true;
  if (filters.q || filters.parentId) return false; // let the server decide
  // A due range (e.g. Today's "due before tomorrow"): same rule as the server, from ≤ due < to.
  if (filters.dueFrom || filters.dueTo) {
    const due = task.dueAt ? Date.parse(task.dueAt) : NaN;
    if (Number.isNaN(due) || (filters.dueFrom && due < Date.parse(filters.dueFrom)) || (filters.dueTo && due >= Date.parse(filters.dueTo))) return false;
  }
  if (filters.projectId && (filters.projectId === "none" ? task.projectId !== null : task.projectId !== filters.projectId)) return false;
  if (filters.assigneeId && (filters.assigneeId === "me" ? task.assigneeId !== meId : task.assigneeId !== filters.assigneeId)) return false;
  if (filters.status && !filters.status.split(",").includes(task.status)) return false;
  return true;
}

/**
 * Creating a task shows it right away: a placeholder goes into every cached list it belongs to (and the
 * sidebar count), then the saved task replaces it. If saving fails, everything rolls back.
 */
export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTaskInput) => api<{ task: TaskDTO }>("/tasks", { method: "POST", json: input }).then((r) => r.task),
    onMutate: async (input) => {
      if (input.parentId) return { snapshot: [] as [readonly unknown[], unknown][], tempId: null }; // subtasks: drawer refetches
      await qc.cancelQueries({ queryKey: ["tasks"] });
      const snapshot = [...qc.getQueriesData({ queryKey: ["tasks"] }), ...qc.getQueriesData({ queryKey: ["spaces"] })];
      const me = qc.getQueryData<{ id: string }>(["me"]);
      const users = qc.getQueryData<PublicUser[]>(["users"]) ?? [];
      const project = qc.getQueryData<ProjectDTO[]>(["projects"])?.find((p) => p.id === input.projectId);
      const assigneeId = input.assigneeId === undefined ? (me?.id ?? null) : input.assigneeId;
      const now = new Date().toISOString();
      const temp: TaskDTO = {
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: input.title,
        description: input.description ?? null,
        status: input.status ?? "TODO",
        priority: input.priority ?? "MEDIUM",
        dueAt: input.dueAt ? new Date(input.dueAt).toISOString() : null,
        dueHasTime: input.dueHasTime ?? false,
        estimateMin: input.estimateMin ?? null,
        position: Number.MAX_SAFE_INTEGER, // last, like the server does
        projectId: input.projectId ?? null,
        project: project ? { id: project.id, name: project.name, color: project.color } : null,
        assigneeId,
        assignee: users.find((u) => u.id === assigneeId) ?? null,
        creatorId: me?.id ?? "",
        parentId: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
        subtaskCount: { total: 0, done: 0 },
        trackedMin: 0,
        nextBlock: null,
      };
      for (const [key, list] of qc.getQueriesData<TaskDTO[]>({ queryKey: ["tasks"] })) {
        if (list && matchesFilters(temp, key[1] as TaskFilters | undefined, me?.id)) qc.setQueryData(key, [...list, temp]);
      }
      if (temp.projectId) {
        qc.setQueryData<SpaceDTO[]>(["spaces"], (spaces) =>
          spaces?.map((s) => {
            const bump = (l: SpaceDTO["lists"][number]) => (l.id === temp.projectId ? { ...l, openCount: l.openCount + 1 } : l);
            return { ...s, lists: s.lists.map(bump), folders: s.folders.map((f) => ({ ...f, lists: f.lists.map(bump) })) };
          }),
        );
      }
      return { snapshot, tempId: temp.id };
    },
    onSuccess: (task, _input, ctx) => {
      // Swap the placeholder for the saved task, so there's no flicker before the refetch.
      if (ctx?.tempId) qc.setQueriesData<TaskDTO[]>({ queryKey: ["tasks"] }, (list) => list?.map((t) => (t.id === ctx.tempId ? task : t)));
    },
    onError: (_err, _input, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => {
      invalidateTaskData(qc);
      qc.invalidateQueries({ queryKey: ["spaces"] });
    },
  });
}

/** Applies a patch to a cached task, resolving project/assignee objects from cache so the UI updates instantly. */
function applyPatch(qc: QueryClient, task: TaskDTO, patch: UpdateTaskInput): TaskDTO {
  const next = { ...task } as TaskDTO;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    (next as unknown as Record<string, unknown>)[key] = value instanceof Date ? value.toISOString() : value;
  }
  if (patch.projectId !== undefined) {
    const p = qc.getQueryData<ProjectDTO[]>(["projects"])?.find((x) => x.id === patch.projectId);
    next.project = p ? { id: p.id, name: p.name, color: p.color } : null;
  }
  if (patch.assigneeId !== undefined) {
    next.assignee = qc.getQueryData<PublicUser[]>(["users"])?.find((u) => u.id === patch.assigneeId) ?? null;
  }
  if (patch.status && patch.status !== task.status) {
    next.completedAt = patch.status === "DONE" ? new Date().toISOString() : null;
  }
  return next;
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTaskInput }) =>
      api<{ task: TaskDTO }>(`/tasks/${id}`, { method: "PATCH", json: patch }).then((r) => r.task),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ["tasks"] });
      await qc.cancelQueries({ queryKey: ["task"] });
      await qc.cancelQueries({ queryKey: ["events"] });
      const snapshot = [...qc.getQueriesData({ queryKey: ["tasks"] }), ...qc.getQueriesData({ queryKey: ["task"] }), ...qc.getQueriesData({ queryKey: ["events"] })];

      qc.setQueriesData<TaskDTO[]>({ queryKey: ["tasks"] }, (list) =>
        list?.map((t) => (t.id === id ? applyPatch(qc, t, patch) : t)),
      );
      qc.setQueriesData<TaskDetailDTO>({ queryKey: ["task"] }, (detail) => {
        if (!detail) return detail;
        const subtasks = detail.subtasks.map((s) => (s.id === id ? applyPatch(qc, s, patch) : s));
        const self = detail.id === id ? { ...applyPatch(qc, detail, patch), subtasks } : { ...detail, subtasks };
        return { ...self, subtaskCount: { total: subtasks.length, done: subtasks.filter((s) => s.status === "DONE").length } };
      });
      // Calendar blocks show their task too (checkbox, strike-through): keep them in step.
      const { title, status, priority } = patch;
      qc.setQueriesData<EventDTO[]>({ queryKey: ["events"] }, (list) =>
        list?.map((e) =>
          e.task?.id === id
            ? { ...e, task: { ...e.task, ...(title !== undefined && { title }), ...(status !== undefined && { status }), ...(priority !== undefined && { priority }) } }
            : e,
        ),
      );
      return { snapshot };
    },
    onError: (_err, _vars, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => invalidateTaskData(qc),
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/tasks/${id}`, { method: "DELETE" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["tasks"] });
      const snapshot = qc.getQueriesData({ queryKey: ["tasks"] });
      qc.setQueriesData<TaskDTO[]>({ queryKey: ["tasks"] }, (list) => list?.filter((t) => t.id !== id));
      return { snapshot };
    },
    onError: (_err, _vars, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => invalidateTaskData(qc),
  });
}
