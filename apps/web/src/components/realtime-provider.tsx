"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { NotificationDTO } from "@orbit/shared";
import { api } from "@/lib/api";
import { activeChannel, getSocket } from "@/lib/socket";
import { bumpUnread, chatKeys, setRead, upsertMessage } from "@/lib/chat";
import { applyCallUpdate } from "@/lib/calls";

const MAX_AUTH_RETRIES = 3;

/** One live connection per tab. Routes server events into the React Query cache. */
export function RealtimeProvider({ userId }: { userId: string }) {
  const qc = useQueryClient();

  useEffect(() => {
    const socket = getSocket();
    let authRetries = 0;

    socket.on("connect", () => {
      authRetries = 0;
      // Anything could have happened while we were offline.
      qc.invalidateQueries({ queryKey: ["chat"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
      qc.invalidateQueries({ queryKey: ["timer"] });
      qc.invalidateQueries({ queryKey: ["calls"] });
    });
    socket.on("connect_error", async (err) => {
      // Access tokens last 15 minutes: refresh through the API, then try again.
      if (err.message !== "unauthorized" || authRetries++ >= MAX_AUTH_RETRIES) return;
      try {
        await api("/auth/me");
        socket.connect();
      } catch {
        /* the API client redirects to /login if the session is gone */
      }
    });

    socket.on("message:new", (message) => {
      upsertMessage(qc, message);
      if (message.author.id === userId) return;
      if (activeChannel.id === message.channelId && document.visibilityState === "visible") {
        setRead(qc, message.channelId);
        api(`/chat/channels/${message.channelId}/read`, { method: "POST" }).catch(() => {});
      } else {
        bumpUnread(qc, message);
      }
    });
    socket.on("message:updated", (message) => upsertMessage(qc, message));
    socket.on("company:changed", () => qc.invalidateQueries({ queryKey: ["me"] }));
    socket.on("channel:read", ({ channelId, lastReadAt }) => setRead(qc, channelId, lastReadAt));
    socket.on("channel:updated", () => {
      qc.invalidateQueries({ queryKey: chatKeys.channels });
      qc.invalidateQueries({ queryKey: chatKeys.browse });
    });
    socket.on("presence:changed", ({ userId: id, online }) => {
      qc.setQueryData<Set<string>>(chatKeys.presence, (prev) => {
        const next = new Set(prev);
        if (online) next.add(id);
        else next.delete(id);
        return next;
      });
    });
    socket.on("notification:new", (n: NotificationDTO) => {
      qc.setQueryData<{ notifications: NotificationDTO[]; unreadCount: number }>(["notifications"], (d) =>
        d && !d.notifications.some((x) => x.id === n.id) ? { notifications: [n, ...d.notifications], unreadCount: d.unreadCount + 1 } : d,
      );
    });
    socket.on("call:updated", (call) => applyCallUpdate(qc, call));
    socket.on("timer:changed", () => qc.invalidateQueries({ queryKey: ["timer"] }));
    socket.on("notes:changed", () => qc.invalidateQueries({ queryKey: ["spaces"] }));
    socket.on("tables:changed", () => qc.invalidateQueries({ queryKey: ["spaces"] }));
    socket.on("planners:changed", () => {
      qc.invalidateQueries({ queryKey: ["planners"] });
      qc.invalidateQueries({ queryKey: ["planner"] });
    });
    // Shared space blocks show on personal calendars too.
    socket.on("space-events:changed", () => {
      qc.invalidateQueries({ queryKey: ["space-events"] });
      qc.invalidateQueries({ queryKey: ["events"] });
    });
    socket.on("events:changed", () => {
      qc.invalidateQueries({ queryKey: ["events"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["time-suggestions"] });
    });

    socket.connect();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [qc, userId]);

  return null;
}
