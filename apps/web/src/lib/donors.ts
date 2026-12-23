"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DonorOverviewDTO, DonorRunDetailDTO, DonorSettingsInput } from "@orbit/shared";
import { api } from "./api";

const keys = {
  overview: ["donors"] as const,
  run: (id: string) => ["donors", "runs", id] as const,
};

/** The setup, and the last year of runs. While a run is going, it checks back every 15 seconds. */
export function useDonors() {
  return useQuery({
    queryKey: keys.overview,
    queryFn: () => api<DonorOverviewDTO>("/donors"),
    refetchInterval: (q) => (q.state.data?.runs.some((r) => r.status === "running") ? 15_000 : false),
  });
}

function useOverviewMutation<T>(fn: (input: T) => Promise<DonorOverviewDTO>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (data) => qc.setQueryData(keys.overview, data) });
}

export const useSetupDonors = () => useOverviewMutation((spaceId: string) => api<DonorOverviewDTO>("/donors/setup", { method: "POST", json: { spaceId } }));
export const useSaveDonorSettings = () => useOverviewMutation((input: DonorSettingsInput) => api<DonorOverviewDTO>("/donors", { method: "PUT", json: input }));
export const useApplyProfile = () => useOverviewMutation((markdown: string) => api<DonorOverviewDTO>("/donors/profile/apply", { method: "POST", json: { markdown } }));

export function useRunNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/donors/run", { method: "POST" }),
    // The run starts in the background; it shows up as running within a moment.
    onSuccess: () => setTimeout(() => void qc.invalidateQueries({ queryKey: keys.overview }), 1500),
  });
}

export function useDraftProfile() {
  return useMutation({ mutationFn: (noteIds: string[]) => api<{ markdown: string }>("/donors/profile/draft", { method: "POST", json: { noteIds } }).then((r) => r.markdown) });
}

export function useDonorRun(id: string) {
  return useQuery({ queryKey: keys.run(id), queryFn: () => api<{ run: DonorRunDetailDTO }>(`/donors/runs/${id}`).then((r) => r.run) });
}

export function useDecideRun(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ approve, markdown }: { approve: boolean; markdown?: string }) =>
      api<{ run: DonorRunDetailDTO }>(`/donors/runs/${id}/${approve ? "approve" : "reject"}`, { method: "POST", json: approve && markdown ? { markdown } : {} }).then((r) => r.run),
    onSuccess: (run) => {
      qc.setQueryData(keys.run(id), run);
      void qc.invalidateQueries({ queryKey: keys.overview });
    },
  });
}
