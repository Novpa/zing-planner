"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CreateTimeEntryInput,
  ListTimeEntriesQuery,
  StartTimerInput,
  TaskDTO,
  TaskDetailDTO,
  TimeEntryDTO,
  TimeSuggestionDTO,
  UpdateTimeEntryInput,
} from "@orbit/shared";
import { api } from "./api";
import { useFeature } from "./company";

/** Re-renders every `intervalMs` so elapsed times tick. */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** "0:42", "12:05", "1:02:03" */
export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Minutes of an entry that fall inside [from, to); running entries count up to now. */
export function entryMinutesWithin(e: TimeEntryDTO, from: Date, to: Date, now = Date.now()) {
  const start = Math.max(new Date(e.startedAt).getTime(), from.getTime());
  const end = Math.min(e.endedAt ? new Date(e.endedAt).getTime() : now, to.getTime());
  return Math.max(0, (end - start) / 60_000);
}

function invalidateTime(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ["timer"] });
  qc.invalidateQueries({ queryKey: ["time-entries"] });
  qc.invalidateQueries({ queryKey: ["time-suggestions"] });
  qc.invalidateQueries({ queryKey: ["tasks"] }); // trackedMin, status
  qc.invalidateQueries({ queryKey: ["task"] });
}

export function useCurrentTimer() {
  return useQuery({
    queryKey: ["timer"],
    queryFn: () => api<{ entry: TimeEntryDTO | null }>("/time-entries/current").then((r) => r.entry),
    enabled: useFeature("time"),
    refetchInterval: 30_000, // pick up starts/stops from other tabs or devices
  });
}

function findCachedTask(qc: QueryClient, id: string): Pick<TaskDTO, "id" | "title" | "project"> | undefined {
  const fromLists = qc.getQueriesData<TaskDTO[]>({ queryKey: ["tasks"] }).flatMap(([, l]) => l ?? []);
  const fromDetails = qc
    .getQueriesData<TaskDetailDTO>({ queryKey: ["task"] })
    .flatMap(([, d]) => (d ? [d, ...d.subtasks] : []));
  return [...fromLists, ...fromDetails].find((t) => t.id === id);
}

export function useStartTimer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StartTimerInput) =>
      api<{ entry: TimeEntryDTO }>("/time-entries/start", { method: "POST", json: input }).then((r) => r.entry),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: ["timer"] });
      const prev = qc.getQueryData<TimeEntryDTO | null>(["timer"]);
      const task = input.taskId ? findCachedTask(qc, input.taskId) : undefined;
      qc.setQueryData<TimeEntryDTO>(["timer"], {
        id: "temp",
        userId: "",
        startedAt: new Date().toISOString(),
        endedAt: null,
        durationMin: null,
        source: "TIMER",
        note: input.note ?? null,
        taskId: input.taskId ?? null,
        task: task ? { id: task.id, title: task.title, project: task.project } : null,
        eventId: null,
      });
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["timer"], ctx?.prev ?? null),
    onSettled: () => invalidateTime(qc),
  });
}

export function useStopTimer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ entry: TimeEntryDTO | null }>("/time-entries/stop", { method: "POST" }).then((r) => r.entry),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["timer"] });
      const prev = qc.getQueryData<TimeEntryDTO | null>(["timer"]);
      qc.setQueryData(["timer"], null);
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["timer"], ctx?.prev ?? null),
    onSettled: () => invalidateTime(qc),
  });
}

type EntryFilters = Partial<Record<keyof ListTimeEntriesQuery, string>>;

export function useTimeEntries(filters: EntryFilters | null) {
  return useQuery({
    queryKey: ["time-entries", filters],
    queryFn: () => {
      const qs = new URLSearchParams(Object.entries(filters!).filter((e): e is [string, string] => !!e[1]));
      return api<{ entries: TimeEntryDTO[] }>(`/time-entries?${qs}`).then((r) => r.entries);
    },
    enabled: !!filters,
    placeholderData: (prev) => prev,
  });
}

export function useLogTime() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTimeEntryInput) =>
      api<{ entry: TimeEntryDTO }>("/time-entries", { method: "POST", json: input }).then((r) => r.entry),
    onMutate: async (input) => {
      if (!input.eventId) return;
      // Hide the suggestion right away.
      await qc.cancelQueries({ queryKey: ["time-suggestions"] });
      qc.setQueryData<TimeSuggestionDTO[]>(["time-suggestions"], (l) => l?.filter((s) => s.eventId !== input.eventId));
    },
    onSettled: () => invalidateTime(qc),
  });
}

export function useUpdateTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTimeEntryInput }) =>
      api<{ entry: TimeEntryDTO }>(`/time-entries/${id}`, { method: "PATCH", json: patch }).then((r) => r.entry),
    onSettled: () => invalidateTime(qc),
  });
}

export function useDeleteTimeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/time-entries/${id}`, { method: "DELETE" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["time-entries"] });
      const snapshot = qc.getQueriesData<TimeEntryDTO[]>({ queryKey: ["time-entries"] });
      qc.setQueriesData<TimeEntryDTO[]>({ queryKey: ["time-entries"] }, (l) => l?.filter((e) => e.id !== id));
      return { snapshot };
    },
    onError: (_e, _v, ctx) => ctx?.snapshot.forEach(([k, d]) => qc.setQueryData(k, d)),
    onSettled: () => invalidateTime(qc),
  });
}

export function useTimeSuggestions() {
  return useQuery({
    queryKey: ["time-suggestions"],
    queryFn: () => api<{ suggestions: TimeSuggestionDTO[] }>("/time-entries/suggestions").then((r) => r.suggestions),
    enabled: useFeature("time"),
    refetchInterval: 5 * 60_000,
  });
}

export function useDismissSuggestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => api<void>(`/time-entries/suggestions/${eventId}/dismiss`, { method: "POST" }),
    onMutate: async (eventId) => {
      await qc.cancelQueries({ queryKey: ["time-suggestions"] });
      const prev = qc.getQueryData<TimeSuggestionDTO[]>(["time-suggestions"]);
      qc.setQueryData<TimeSuggestionDTO[]>(["time-suggestions"], (l) => l?.filter((s) => s.eventId !== eventId));
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["time-suggestions"], ctx?.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time-suggestions"] }),
  });
}
