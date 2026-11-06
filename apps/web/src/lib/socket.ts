"use client";

import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@orbit/shared";

export type OrbitSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * The API's realtime endpoint. In development the web app (:3100) and API (:4100) share the
 * "localhost" cookie jar, so the session cookie authenticates the socket. In production serve
 * /socket.io from the same domain as the app (or set NEXT_PUBLIC_SOCKET_URL).
 */
const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? "http://localhost:4100";

let socket: OrbitSocket | null = null;

export function getSocket(): OrbitSocket {
  socket ??= io(SOCKET_URL, { withCredentials: true, autoConnect: false, transports: ["websocket", "polling"] });
  return socket;
}

/** Which chat channel is on screen, so incoming messages there aren't counted as unread. */
export const activeChannel = { id: null as string | null };
