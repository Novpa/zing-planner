"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LoginInput, MeDTO, PublicUser, UpdateProfileInput } from "@orbit/shared";
import { api } from "./api";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: MeDTO }>("/auth/me").then((r) => r.user),
    staleTime: 5 * 60 * 1000,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api<{ user: PublicUser }>("/auth/login", { method: "POST", json: input }),
    meta: { errorToast: false }, // shown under the form
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateProfileInput) => api<{ user: MeDTO }>("/users/me", { method: "PATCH", json: patch }).then((r) => r.user),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ["me"] });
      const prev = qc.getQueryData<MeDTO>(["me"]);
      qc.setQueryData<MeDTO>(["me"], (me) => me && { ...me, ...patch });
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["me"], ctx?.prev),
    onSuccess: (user) => {
      qc.setQueryData(["me"], user);
      qc.invalidateQueries({ queryKey: ["users"] });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/auth/logout", { method: "POST" }),
    onSettled: () => {
      qc.clear();
      window.location.href = "/login";
    },
  });
}
