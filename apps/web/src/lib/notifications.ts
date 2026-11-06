"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationDTO } from "@orbit/shared";
import { api } from "./api";

type ListResponse = { notifications: NotificationDTO[]; unreadCount: number };

/** Polls so reminders show up without a refresh (realtime push arrives with the chat milestone). */
export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<ListResponse>("/notifications?limit=30"),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/notifications/${id}/read`, { method: "POST" }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["notifications"] });
      const prev = qc.getQueryData<ListResponse>(["notifications"]);
      qc.setQueryData<ListResponse>(["notifications"], (d) => {
        if (!d) return d;
        const wasUnread = d.notifications.some((n) => n.id === id && !n.readAt);
        return {
          notifications: d.notifications.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
          unreadCount: Math.max(0, d.unreadCount - (wasUnread ? 1 : 0)),
        };
      });
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["notifications"], ctx?.prev),
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/notifications/read-all", { method: "POST" }),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["notifications"] });
      const prev = qc.getQueryData<ListResponse>(["notifications"]);
      const now = new Date().toISOString();
      qc.setQueryData<ListResponse>(["notifications"], (d) =>
        d && { notifications: d.notifications.map((n) => ({ ...n, readAt: n.readAt ?? now })), unreadCount: 0 },
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["notifications"], ctx?.prev),
  });
}
