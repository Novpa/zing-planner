"use client";

import { io, type Socket } from "socket.io-client";
import { api } from "./api";
import type { ClientToServerEvents, ServerToClientEvents } from "@orbit/shared";

export type OrbitSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * The API's realtime endpoint (NEXT_PUBLIC_SOCKET_URL in production, e.g. https://api.example.com).
 * The API may be on another domain than the web app, so the socket doesn't rely on cookies: before
 * every (re)connect it fetches a 2-minute token through the same-origin /api proxy.
 */
const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? "http://localhost:4100";

let socket: OrbitSocket | null = null;

export function getSocket(): OrbitSocket {
  socket ??= io(SOCKET_URL, {
    withCredentials: true,
    autoConnect: false,
    transports: ["websocket", "polling"],
    auth: (cb) => {
      api<{ token: string }>("/auth/socket-token")
        .then(({ token }) => cb({ token }))
        .catch(() => cb({}));
    },
  });
  return socket;
}

/** Which chat channel is on screen, so incoming messages there aren't counted as unread. */
export const activeChannel = { id: null as string | null };
