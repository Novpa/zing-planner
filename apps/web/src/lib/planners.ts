"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CreatePlannerInput, CreateSpaceEventInput, EventDTO, MeDTO, PlannerDTO, SpaceCalendarDTO, SpaceEventDTO, UpdatePlannerInput, UpdateSpaceEventInput } from "@orbit/shared";
import { api } from "./api";

// ---------- Planners (made from a template)

export function usePlanners() {
  return useQuery({ queryKey: ["planners"], queryFn: () => api<{ planners: PlannerDTO[] }>("/planners").then((r) => r.planners) });
}

export function usePlanner(id: string) {
  return useQuery({ queryKey: ["planner", id], queryFn: () => api<{ planner: PlannerDTO }>(`/planners/${id}`).then((r) => r.planner) });
}

function invalidatePlanners(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ["planners"] });
  qc.invalidateQueries({ queryKey: ["planner"] });
}

export function useCreatePlanner() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlannerInput) => api<{ planner: PlannerDTO }>("/planners", { method: "POST", json: input }).then((r) => r.planner),
    onSuccess: (planner) => qc.setQueryData(["planner", planner.id], planner),
    onSettled: () => invalidatePlanners(qc),
  });
}

export function useUpdatePlanner() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdatePlannerInput }) =>
      api<{ planner: PlannerDTO }>(`/planners/${id}`, { method: "PATCH", json: patch }).then((r) => r.planner),
    onSuccess: (planner) => qc.setQueryData(["planner", planner.id], planner),
    onSettled: () => invalidatePlanners(qc),
  });
}

export function useDeletePlanner() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/planners/${id}`, { method: "DELETE" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["planners"] }),
    meta: { successToast: "Planner deleted" },
  });
}

// ---------- Blocks on space calendars

export function useSpaceEvents(spaceIds: string[], range: { from: Date; to: Date } | null) {
  const key = range && { spaceIds: spaceIds.join(","), from: range.from.toISOString(), to: range.to.toISOString() };
  return useQuery({
    queryKey: ["space-events", key],
    queryFn: () => api<SpaceCalendarDTO>(`/planners/events?${new URLSearchParams(key!)}`),
    enabled: !!range && spaceIds.length > 0,
    placeholderData: (prev) => prev, // keep showing the old week while the next one loads
  });
}

const toISO = (d: Date | string) => (d instanceof Date ? d.toISOString() : d);

function snapshot(qc: QueryClient) {
  return qc.getQueriesData<SpaceCalendarDTO>({ queryKey: ["space-events"] });
}
const rollback = (qc: QueryClient, ctx?: { snapshot: ReturnType<typeof snapshot> }) => ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data));

/** Optimistic changes to the space blocks in every loaded range. */
function patchBlocks(qc: QueryClient, fn: (events: SpaceEventDTO[]) => SpaceEventDTO[]) {
  qc.setQueriesData<SpaceCalendarDTO>({ queryKey: ["space-events"] }, (cal) => cal && { ...cal, events: fn(cal.events) });
}

function invalidateBlocks(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ["space-events"] });
  qc.invalidateQueries({ queryKey: ["events"] }); // shared blocks show on personal calendars
  qc.invalidateQueries({ queryKey: ["tasks"] }); // each block is a task
  qc.invalidateQueries({ queryKey: ["spaces"] }); // list counts change
}

export function useCreateSpaceEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSpaceEventInput) => api<{ event: SpaceEventDTO }>("/planners/events", { method: "POST", json: input }).then((r) => r.event),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: ["space-events"] });
      const snap = snapshot(qc);
      const me = qc.getQueryData<MeDTO>(["me"]);
      const temp: SpaceEventDTO = {
        id: `temp-${Date.now()}`,
        spaceId: input.spaceId,
        title: input.title,
        description: input.description ?? null,
        startAt: toISO(input.startAt as Date),
        endAt: toISO(input.endAt as Date),
        allDay: input.allDay ?? false,
        color: input.color ?? null,
        everyone: input.everyone ?? true,
        attendeeIds: input.attendeeIds ?? [],
        taskId: null,
        task: null,
        createdBy: me ? { id: me.id, name: me.name, avatarColor: me.avatarColor } : null,
        updatedAt: new Date().toISOString(),
      };
      patchBlocks(qc, (list) => [...list, temp]);
      return { snapshot: snap };
    },
    onError: (_e, _v, ctx) => rollback(qc, ctx),
    onSettled: () => invalidateBlocks(qc),
  });
}

export function useUpdateSpaceEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateSpaceEventInput }) =>
      api<{ event: SpaceEventDTO }>(`/planners/events/${id}`, { method: "PATCH", json: patch }).then((r) => r.event),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ["space-events"] });
      const snap = snapshot(qc);
      patchBlocks(qc, (list) =>
        list.map((e) =>
          e.id === id
            ? {
                ...e,
                ...(patch.title !== undefined && { title: patch.title }),
                ...(patch.allDay !== undefined && { allDay: patch.allDay }),
                ...(patch.color !== undefined && { color: patch.color }),
                ...(patch.startAt && { startAt: toISO(patch.startAt as Date) }),
                ...(patch.endAt && { endAt: toISO(patch.endAt as Date) }),
              }
            : e,
        ),
      );
      return { snapshot: snap };
    },
    onError: (_e, _v, ctx) => rollback(qc, ctx),
    onSettled: () => invalidateBlocks(qc),
  });
}

export function useDeleteSpaceEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/planners/events/${id}`, { method: "DELETE" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["space-events"] });
      const snap = snapshot(qc);
      patchBlocks(qc, (list) => list.filter((e) => e.id !== id));
      return { snapshot: snap };
    },
    onError: (_e, _v, ctx) => rollback(qc, ctx),
    onSettled: () => invalidateBlocks(qc),
  });
}

/** ZingCalendar draws EventDTOs: a space block becomes one, in the space's color unless it has its own. */
export function toCalendarEventDTO(e: SpaceEventDTO, spaceColor: string): EventDTO {
  const by = e.createdBy ?? { id: "", name: "", avatarColor: spaceColor };
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    startAt: e.startAt,
    endAt: e.endAt,
    allDay: e.allDay,
    color: e.color ?? spaceColor,
    ownerId: by.id,
    owner: by,
    source: "space",
    externalUrl: null,
    taskId: e.taskId,
    task: e.task && { id: e.task.id, title: e.task.title, status: e.task.status, priority: e.task.priority, project: e.task.project },
    busy: false,
  };
}
