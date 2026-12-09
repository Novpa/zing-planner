"use client";

import { useEffect } from "react";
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
    meta: { successToast: "Google Calendar synced" },
    onSettled: () => invalidateCalendar(qc),
  });
}

export function useDisconnectGoogle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/integrations/google", { method: "DELETE" }),
    meta: { successToast: "Google Calendar disconnected" },
    onSettled: () => invalidateCalendar(qc),
  });
}

/** Turn the notes → Google Drive copy on/off. The first time, Google asks for Drive access (we redirect there). */
export function useDriveNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const res = await api<IntegrationsStatusDTO | { url: string }>("/integrations/google/drive", { method: "POST", json: { enabled } });
      if ("url" in res) window.location.href = res.url;
      return res;
    },
    onSuccess: (res) => !("url" in res) && qc.setQueryData(["integrations"], res),
  });
}

export function useSyncDriveNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<IntegrationsStatusDTO>("/integrations/google/drive/sync", { method: "POST" }),
    meta: { successToast: "Updating your notes in Google Drive" },
    onSuccess: (res) => qc.setQueryData(["integrations"], res),
    onSettled: () => qc.invalidateQueries({ queryKey: ["integrations"] }),
  });
}

const VIEW_SYNC_MIN_MS = 20_000;
let lastViewSync = 0;

/**
 * While a calendar view is on screen: ask the server to pull Google changes when the view opens and
 * whenever the tab regains focus (throttled here and on the server). New events then arrive over the socket.
 */
export function useGoogleSyncOnView() {
  const { data } = useIntegrations();
  const qc = useQueryClient();
  const connected = !!data?.google.connected;

  useEffect(() => {
    if (!connected) return;
    const sync = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastViewSync < VIEW_SYNC_MIN_MS) return;
      lastViewSync = Date.now();
      api<IntegrationsStatusDTO>("/integrations/google/sync?ifStale=1", { method: "POST" })
        .then((status) => qc.setQueryData(["integrations"], status))
        .catch(() => {}); // a failed background check shouldn't bother anyone; Settings shows sync errors
    };
    sync();
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [connected, qc]);
}
