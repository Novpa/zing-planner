"use client";

import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CallDTO, CallJoinDTO, CallsStatusDTO, StartCallInput } from "@orbit/shared";
import { api } from "./api";
import { useFeature } from "./company";

export const callKeys = {
  status: ["calls", "status"] as const,
  list: (channelId?: string) => ["calls", "list", channelId ?? "all"] as const,
  one: (id: string) => ["calls", "one", id] as const,
};

export function useCallsStatus() {
  return useQuery({ queryKey: callKeys.status, queryFn: () => api<CallsStatusDTO>("/calls/status"), staleTime: 5 * 60_000, enabled: useFeature("calls") });
}

export function useCalls(channelId?: string) {
  return useQuery({
    queryKey: callKeys.list(channelId),
    queryFn: () => api<{ calls: CallDTO[] }>(`/calls${channelId ? `?channelId=${channelId}&limit=5` : ""}`).then((r) => r.calls),
    enabled: useFeature("calls"),
  });
}

export function useCall(id: string) {
  return useQuery({ queryKey: callKeys.one(id), queryFn: () => api<{ call: CallDTO }>(`/calls/${id}`).then((r) => r.call) });
}

/** Live socket update: patch the call everywhere it's cached. */
export function applyCallUpdate(qc: QueryClient, call: CallDTO) {
  qc.setQueryData(callKeys.one(call.id), call);
  qc.setQueriesData<CallDTO[]>({ queryKey: ["calls", "list"] }, (list) => {
    if (!list) return list;
    return list.some((c) => c.id === call.id) ? list.map((c) => (c.id === call.id ? call : c)) : list;
  });
  // A brand-new call isn't in any list yet.
  qc.invalidateQueries({ queryKey: ["calls", "list"], predicate: (q) => !(q.state.data as CallDTO[] | undefined)?.some((c) => c.id === call.id) });
}

/** Start (or join the live) call and open the call page. */
export function useStartCall() {
  const router = useRouter();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StartCallInput) => api<{ call: CallDTO }>("/calls", { method: "POST", json: input }).then((r) => r.call),
    onSuccess: (call) => {
      applyCallUpdate(qc, call);
      router.push(`/calls/${call.id}`);
    },
  });
}

export const joinCall = (id: string) => api<CallJoinDTO>(`/calls/${id}/join`, { method: "POST" });
export const pingCall = (id: string) => api<void>(`/calls/${id}/heartbeat`, { method: "POST" });

/** Also used from `pagehide`, where only keepalive requests survive the tab closing. */
export function leaveCall(id: string, { keepalive = false } = {}) {
  return fetch(`/api/v1/calls/${id}/leave`, { method: "POST", credentials: "include", keepalive }).catch(() => {});
}

export function useDeleteRecording() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/calls/recordings/${id}`, { method: "DELETE" }),
    meta: { successToast: "Recording deleted" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["calls"] }),
  });
}

export function formatDuration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
