import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import IORedis from "ioredis";
import type { ClientToServerEvents, ServerToClientEvents } from "@orbit/shared";
import { env } from "./env";
import { prisma } from "./prisma";
import { ACCESS_COOKIE } from "./cookies";
import { verifyAccess, verifySocketToken } from "./tokens";

type SocketData = { userId: string; name: string; lastTypingAt: Map<string, number> };
type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type EventName = keyof ServerToClientEvents;

let io: IO | null = null;
let redisClients: IORedis[] = [];

/** Everything emitted while running tests, for assertions. */
export const testEmits: { room: string; event: EventName; data: unknown }[] = [];

const userRoom = (userId: string) => `user:${userId}`;
const channelRoom = (channelId: string) => `channel:${channelId}`;
const TYPING_THROTTLE_MS = 2000;

function readCookie(header: string | undefined, name: string) {
  for (const part of header?.split(";") ?? []) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/** Attach Socket.IO to the HTTP server. Clients authenticate with the same access cookie as the REST API. */
export function initRealtime(server: HttpServer): IO {
  io = new Server(server, {
    cors: { origin: env.webOrigin, credentials: true },
    serveClient: false,
  });

  // Several API instances share rooms through Redis.
  if (env.redisUrl && !env.isTest) {
    const pub = new IORedis(env.redisUrl);
    const sub = pub.duplicate();
    redisClients = [pub, sub];
    io.adapter(createAdapter(pub, sub));
  }

  io.use(async (socket, next) => {
    try {
      // Production: a short-lived token from /auth/socket-token. Local dev: the shared localhost cookie also works.
      const handshakeToken = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
      const cookie = readCookie(socket.handshake.headers.cookie, ACCESS_COOKIE);
      if (typeof handshakeToken !== "string" && !cookie) return next(new Error("unauthorized"));
      const sub = typeof handshakeToken === "string" ? verifySocketToken(handshakeToken) : verifyAccess(cookie!).sub;
      const user = await prisma.user.findUnique({ where: { id: sub }, select: { id: true, name: true, active: true } });
      if (!user?.active) return next(new Error("unauthorized"));
      socket.data = { userId: user.id, name: user.name, lastTypingAt: new Map() };
      next();
    } catch {
      next(new Error("unauthorized")); // expired token: the client refreshes and reconnects
    }
  });

  io.on("connection", async (socket) => {
    const { userId } = socket.data;
    const memberships = await prisma.channelMember.findMany({ where: { userId }, select: { channelId: true } });
    await socket.join([userRoom(userId), ...memberships.map((m) => channelRoom(m.channelId))]);

    // First connection for this user (across all instances) → they just came online.
    if ((await io!.in(userRoom(userId)).fetchSockets()).length === 1) io!.emit("presence:changed", { userId, online: true });

    socket.on("typing", ({ channelId }) => {
      if (typeof channelId !== "string" || !socket.rooms.has(channelRoom(channelId))) return;
      const last = socket.data.lastTypingAt.get(channelId) ?? 0;
      if (Date.now() - last < TYPING_THROTTLE_MS) return;
      socket.data.lastTypingAt.set(channelId, Date.now());
      socket.to(channelRoom(channelId)).emit("typing", { channelId, userId, name: socket.data.name });
    });

    socket.on("disconnect", async () => {
      if (!io) return;
      if ((await io.in(userRoom(userId)).fetchSockets()).length === 0) io.emit("presence:changed", { userId, online: false });
    });
  });

  return io;
}

function emit<E extends EventName>(room: string, event: E, ...args: Parameters<ServerToClientEvents[E]>) {
  if (env.isTest) testEmits.push({ room, event, data: args[0] });
  if (!io) return;
  // The public helpers below are typed per event; Socket.IO's own overloads can't follow a generic event name.
  const target = io.to(room) as unknown as { emit: (event: string, ...data: unknown[]) => boolean };
  target.emit(event, ...args);
}

export const emitToUser = <E extends EventName>(userId: string, event: E, ...args: Parameters<ServerToClientEvents[E]>) =>
  emit(userRoom(userId), event, ...args);

export const emitToChannel = <E extends EventName>(channelId: string, event: E, ...args: Parameters<ServerToClientEvents[E]>) =>
  emit(channelRoom(channelId), event, ...args);

/** Subscribe all of a user's open connections to a channel (after joining or being added). */
export function joinChannelRoom(userId: string, channelId: string) {
  io?.in(userRoom(userId)).socketsJoin(channelRoom(channelId));
}

export function leaveChannelRoom(userId: string, channelId: string) {
  io?.in(userRoom(userId)).socketsLeave(channelRoom(channelId));
}

/** Ids of users with at least one live connection. */
export async function onlineUserIds(): Promise<string[]> {
  if (!io) return [];
  const sockets = await io.fetchSockets();
  return [...new Set(sockets.map((s) => s.data.userId))];
}

export async function closeRealtime() {
  await io?.close();
  io = null;
  redisClients.forEach((c) => c.disconnect());
  redisClients = [];
}
