"use client";

import { useQuery } from "@tanstack/react-query";
import type { PublicUser } from "@orbit/shared";
import { api } from "./api";

export function useUsers() {
  return useQuery({
    queryKey: ["users"],
    queryFn: () => api<{ users: PublicUser[] }>("/users").then((r) => r.users),
    staleTime: 5 * 60 * 1000,
  });
}
