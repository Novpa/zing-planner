"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IntegrationsStatusDTO } from "@orbit/shared";
import { api } from "./api";

export function useIntegrations() {
  return useQuery({ queryKey: ["integrations"], queryFn: () => api<IntegrationsStatusDTO>("/integrations") });
}

/** Sends the browser to Google's consent screen; Google redirects back to Settings. */
export async function connectGoogle() {
  const { url } = await api<{ url: string }>("/integrations/google/connect");
  window.location.href = url;
}

function invalidateCalendar(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["integrations"] });
  qc.invalidateQueries({ queryKey: ["events"] });
  qc.invalidateQueries({ queryKey: ["time-suggestions"] });
}

export function useSyncGoogle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<IntegrationsStatusDTO>("/integrations/google/sync", { method: "POST" }),
    onSettled: () => invalidateCalendar(qc),
  });
}

export function useDisconnectGoogle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/integrations/google", { method: "DELETE" }),
    onSettled: () => invalidateCalendar(qc),
  });
}
