"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CreateEventInput, EventDTO, MeDTO, SeriesScope, TaskDTO, UpdateEventInput } from "@orbit/shared";
import { api } from "./api";

export interface EventRange {
  from: Date;
  to: Date;
  userId?: string;
  /** Everyone's calendars together (managers/admins). */
  team?: boolean;
}

export function useEvents(range: EventRange | null) {
  const key = range && { from: range.from.toISOString(), to: range.to.toISOString(), userId: range.userId, team: range.team };
  return useQuery({
    queryKey: ["events", key],
    queryFn: () => {
      const qs = new URLSearchParams({ from: key!.from, to: key!.to, ...(key!.userId && { userId: key!.userId }), ...(key!.team && { team: "1" }) });
      return api<{ events: EventDTO[] }>(`/events?${qs}`).then((r) => r.events);
    },
    enabled: !!range,
    placeholderData: (prev) => prev, // keep showing the old week while the next one loads
  });
}

const toISO = (d: Date | string | undefined) => (d instanceof Date ? d.toISOString() : d);

function snapshotEvents(qc: QueryClient) {
  return qc.getQueriesData<EventDTO[]>({ queryKey: ["events"] });
}

function invalidate(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ["events"] });
  qc.invalidateQueries({ queryKey: ["tasks"] }); // tasks show their next scheduled block
  qc.invalidateQueries({ queryKey: ["task"] });
  qc.invalidateQueries({ queryKey: ["spaces"] }); // "Add to list" creates a task: list counts change
}

export function useCreateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEventInput) => api<{ event: EventDTO }>("/events", { method: "POST", json: input }).then((r) => r.event),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: ["events"] });
      const snapshot = snapshotEvents(qc);
      const task = input.taskId
        ? qc.getQueriesData<TaskDTO[]>({ queryKey: ["tasks"] }).flatMap(([, l]) => l ?? []).find((t) => t.id === input.taskId)
        : undefined;
      const me = qc.getQueryData<MeDTO>(["me"]);
      const temp: EventDTO = {
        id: `temp-${Date.now()}`,
        title: input.title ?? task?.title ?? "",
        description: input.description ?? null,
        startAt: toISO(input.startAt as Date)!,
        endAt: toISO(input.endAt as Date)!,
        allDay: input.allDay ?? false,
        color: input.color ?? null,
        ownerId: me?.id ?? "",
        owner: { id: me?.id ?? "", name: me?.name ?? "", avatarColor: me?.avatarColor ?? "#6366f1" },
        busy: false,
        source: "orbit",
        externalUrl: null,
        taskId: input.taskId ?? null,
        task: task ? { id: task.id, title: task.title, status: task.status, priority: task.priority, project: task.project } : null,
      };
      qc.setQueriesData<EventDTO[]>({ queryKey: ["events"] }, (list) => list && [...list, temp]);
      return { snapshot };
    },
    onError: (_e, _v, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => invalidate(qc),
  });
}

export function useUpdateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateEventInput }) =>
      api<{ event: EventDTO }>(`/events/${id}`, { method: "PATCH", json: patch }).then((r) => r.event),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ["events"] });
      const snapshot = snapshotEvents(qc);
      // Changes to several blocks of a series come back from the server (the list is refetched).
      if ((patch.scope && patch.scope !== "this") || patch.repeat !== undefined) return { snapshot };
      qc.setQueriesData<EventDTO[]>({ queryKey: ["events"] }, (list) =>
        list?.map((e) =>
          e.id === id
            ? {
                ...e,
                ...(patch.title !== undefined && { title: patch.title }),
                ...(patch.allDay !== undefined && { allDay: patch.allDay }),
                ...(patch.color !== undefined && { color: patch.color }),
                ...(patch.startAt && { startAt: toISO(patch.startAt as Date)! }),
                ...(patch.endAt && { endAt: toISO(patch.endAt as Date)! }),
              }
            : e,
        ),
      );
      return { snapshot };
    },
    onError: (_e, _v, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => invalidate(qc),
  });
}

/** Deletes a block; for a block of a series, `scope` says which ones (it, it and later ones, or all). */
export function useDeleteEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (target: string | { id: string; scope: SeriesScope }) => {
      const { id, scope } = typeof target === "string" ? { id: target, scope: "this" as const } : target;
      return api<void>(`/events/${id}${scope === "this" ? "" : `?scope=${scope}`}`, { method: "DELETE" });
    },
    onMutate: async (target) => {
      await qc.cancelQueries({ queryKey: ["events"] });
      const snapshot = snapshotEvents(qc);
      const { id, scope } = typeof target === "string" ? { id: target, scope: "this" } : target;
      const series = scope === "this" ? null : qc.getQueriesData<EventDTO[]>({ queryKey: ["events"] }).flatMap(([, l]) => l ?? []).find((e) => e.id === id);
      const start = series && new Date(series.startAt).getTime();
      qc.setQueriesData<EventDTO[]>({ queryKey: ["events"] }, (list) =>
        list?.filter((e) =>
          series?.seriesId && e.seriesId === series.seriesId ? scope === "following" && new Date(e.startAt).getTime() < start! : e.id !== id,
        ),
      );
      return { snapshot };
    },
    onError: (_e, _v, ctx) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => invalidate(qc),
  });
}
