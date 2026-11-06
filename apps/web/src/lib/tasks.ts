"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CreateProjectInput,
  CreateTaskInput,
  ListTasksQuery,
  ProjectDTO,
  PublicUser,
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

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTaskInput) => api<{ task: TaskDTO }>("/tasks", { method: "POST", json: input }).then((r) => r.task),
    onSettled: () => invalidateTaskData(qc),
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
      const snapshot = [...qc.getQueriesData({ queryKey: ["tasks"] }), ...qc.getQueriesData({ queryKey: ["task"] })];

      qc.setQueriesData<TaskDTO[]>({ queryKey: ["tasks"] }, (list) =>
        list?.map((t) => (t.id === id ? applyPatch(qc, t, patch) : t)),
      );
      qc.setQueriesData<TaskDetailDTO>({ queryKey: ["task"] }, (detail) => {
        if (!detail) return detail;
        const subtasks = detail.subtasks.map((s) => (s.id === id ? applyPatch(qc, s, patch) : s));
        const self = detail.id === id ? { ...applyPatch(qc, detail, patch), subtasks } : { ...detail, subtasks };
        return { ...self, subtaskCount: { total: subtasks.length, done: subtasks.filter((s) => s.status === "DONE").length } };
      });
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
