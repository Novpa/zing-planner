"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CreateFolderInput,
  CreateProjectInput,
  CreateSpaceInput,
  FolderDTO,
  ListSummaryDTO,
  ProjectDTO,
  SpaceDTO,
  UpdateFolderInput,
  UpdateProjectInput,
  UpdateSpaceInput,
} from "@orbit/shared";
import { api } from "./api";

/** MIME type used when a task row is dragged (natively) onto a list in the sidebar. */
export const TASK_DRAG_TYPE = "application/x-orbit-task";

export const spaceKeys = {
  tree: ["spaces"] as const,
  list: (id: string) => ["lists", id] as const,
};

/** The whole sidebar tree: spaces → folders → lists, with progress counts. */
export function useSpaces() {
  return useQuery({
    queryKey: spaceKeys.tree,
    // `?? []`: the website can deploy before the API that adds notes/tables; don't crash in between.
    queryFn: () => api<{ spaces: SpaceDTO[] }>("/spaces").then((r) => r.spaces.map((s) => ({ ...s, notes: s.notes ?? [], tables: s.tables ?? [] }))),
  });
}

export function useList(id: string) {
  return useQuery({ queryKey: spaceKeys.list(id), queryFn: () => api<{ project: ProjectDTO }>(`/projects/${id}`).then((r) => r.project) });
}

/** Structure changed: everything that shows lists or their counts refreshes. */
function invalidateStructure(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: spaceKeys.tree });
  qc.invalidateQueries({ queryKey: ["lists"] });
  qc.invalidateQueries({ queryKey: ["projects"] });
  qc.invalidateQueries({ queryKey: ["tasks"] });
}

function useStructureMutation<TInput, TOut>(fn: (input: TInput) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => invalidateStructure(qc) });
}

type Patch<T> = { id: string; patch: T };

export const useCreateSpace = () => useStructureMutation((input: CreateSpaceInput) => api<{ id: string }>("/spaces", { method: "POST", json: input }));
export const useUpdateSpace = () => useStructureMutation(({ id, patch }: Patch<UpdateSpaceInput>) => api<void>(`/spaces/${id}`, { method: "PATCH", json: patch }));
export const useDeleteSpace = () => useStructureMutation((id: string) => api<void>(`/spaces/${id}`, { method: "DELETE" }));

export const useCreateFolder = () => useStructureMutation((input: CreateFolderInput) => api<{ folder: FolderDTO }>("/folders", { method: "POST", json: input }));
export const useUpdateFolder = () => useStructureMutation(({ id, patch }: Patch<UpdateFolderInput>) => api<void>(`/folders/${id}`, { method: "PATCH", json: patch }));
export const useDeleteFolder = () => useStructureMutation((id: string) => api<void>(`/folders/${id}`, { method: "DELETE" }));

export const useCreateList = () => useStructureMutation((input: CreateProjectInput) => api<{ project: ProjectDTO }>("/projects", { method: "POST", json: input }));
export const useUpdateList = () => useStructureMutation(({ id, patch }: Patch<UpdateProjectInput>) => api<{ project: ProjectDTO }>(`/projects/${id}`, { method: "PATCH", json: patch }));

// ── Tree helpers ─────────────────────────────────────────────────────────────

export interface ListPlace {
  space: SpaceDTO;
  folder: FolderDTO | null;
  list: ListSummaryDTO;
}

/** Every list in the tree with where it lives, in sidebar order. */
export function allLists(spaces: SpaceDTO[]): ListPlace[] {
  return spaces.flatMap((space) => [
    ...space.lists.map((list) => ({ space, folder: null, list })),
    ...space.folders.flatMap((folder) => folder.lists.map((list) => ({ space, folder, list }))),
  ]);
}

export const findList = (spaces: SpaceDTO[], id: string) => allLists(spaces).find((p) => p.list.id === id) ?? null;

/** "Marketing › Campaigns" */
export const placeLabel = (p: Pick<ListPlace, "space" | "folder">) => (p.folder ? `${p.space.name} › ${p.folder.name}` : p.space.name);

export function spaceCounts(space: SpaceDTO) {
  const lists = [...space.lists, ...space.folders.flatMap((f) => f.lists)];
  return lists.reduce((acc, l) => ({ lists: acc.lists + 1, open: acc.open + l.openCount, done: acc.done + l.doneCount }), { lists: 0, open: 0, done: 0 });
}
