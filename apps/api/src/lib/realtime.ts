import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import IORedis from "ioredis";
import type { ClientToServerEvents, Role, ServerToClientEvents, TableChange } from "@orbit/shared";
import { env } from "./env";
import { prisma } from "./prisma";
import { ACCESS_COOKIE } from "./cookies";
import { verifyAccess, verifySocketToken } from "./tokens";
import { joinNote, leaveAllNotes, leaveNote, receiveAwareness, receiveSync } from "./notes-collab";
import { findVisibleNote } from "../services/notes.service";
import { findVisibleTable } from "../services/tables.service";
import { activeCompany, getCompany, hasFeature } from "../services/companies.service";
import { asCompany, asSystem, currentCompanyId } from "./tenant";

type SocketData = { userId: string; companyId: string; name: string; role: Role; lastTypingAt: Map<string, number> };
type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type EventName = keyof ServerToClientEvents;

let io: IO | null = null;
let redisClients: IORedis[] = [];

/** Everything emitted while running tests, for assertions. */
export const testEmits: { room: string; event: EventName; data: unknown }[] = [];

const userRoom = (userId: string) => `user:${userId}`;
const channelRoom = (channelId: string) => `channel:${channelId}`;
/** Everyone online in one company (presence, "the tree changed"): companies never hear each other. */
const companyRoom = (companyId: string) => `company:${companyId}`;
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
    cors: { origin: env.webOrigins, credentials: true },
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
      const user = await asSystem(() => prisma.user.findUnique({ where: { id: sub }, select: { id: true, companyId: true, name: true, role: true, active: true } }));
      if (!user?.active || (await getCompany(user.companyId))?.status !== "ACTIVE") return next(new Error("unauthorized"));
      socket.data = { userId: user.id, companyId: user.companyId, name: user.name, role: user.role, lastTypingAt: new Map() };
      next();
    } catch {
      next(new Error("unauthorized")); // expired token: the client refreshes and reconnects
    }
  });

  io.on("connection", (socket) => {
    const { userId, companyId } = socket.data;
    const room = companyRoom(companyId);
    // Everything a socket does runs inside its company, like a REST request.
    const on: typeof socket.on = (event, handler) => socket.on(event, ((...args: never[]) => asCompany(companyId, () => (handler as (...a: never[]) => unknown)(...args))) as never);
    // Handlers are attached first, synchronously: anything the client sends right after connecting
    // (e.g. joining an open note) would otherwise arrive before they exist and be dropped.
    void socket.join(room); // right away: presence counts this socket from the start
    void asCompany(companyId, async () => {
      const memberships = await prisma.channelMember.findMany({ where: { userId }, select: { channelId: true } });
      await socket.join([userRoom(userId), ...memberships.map((m) => channelRoom(m.channelId))]);
      // First connection for this user (across all instances) → they just came online.
      if ((await io!.in(userRoom(userId)).fetchSockets()).length === 1) io!.to(room).emit("presence:changed", { userId, online: true });
    }).catch((err) => console.error("[realtime] connection setup failed", err));

    on("typing", ({ channelId }) => {
      if (typeof channelId !== "string" || !socket.rooms.has(channelRoom(channelId))) return;
      const last = socket.data.lastTypingAt.get(channelId) ?? 0;
      if (Date.now() - last < TYPING_THROTTLE_MS) return;
      socket.data.lastTypingAt.set(channelId, Date.now());
      socket.to(channelRoom(channelId)).emit("typing", { channelId, userId, name: socket.data.name });
    });

    // Live note editing: only people who can see the note's space may join its room.
    const noteRoom = (noteId: string) => `note:${noteId}`;
    on("note:join", async ({ noteId }, ack) => {
      if (typeof ack !== "function") return;
      try {
        if (typeof noteId !== "string") throw new Error("bad note");
        if (!hasFeature(await activeCompany(companyId), "notes")) throw new Error("notes are off");
        await findVisibleNote({ sub: userId, role: socket.data.role, companyId }, noteId);
        await socket.join(noteRoom(noteId));
        await joinNote(noteId, {
          id: socket.id,
          userId,
          sendSync: (message) => socket.emit("note:sync", { noteId, message }),
          sendAwareness: (update) => socket.emit("note:awareness", { noteId, update }),
        });
        ack({ ok: true });
      } catch {
        ack({ ok: false, error: "Note not found" });
      }
    });
    on("note:sync", ({ noteId, message }) => {
      if (typeof noteId === "string" && message instanceof Uint8Array && socket.rooms.has(noteRoom(noteId))) receiveSync(noteId, socket.id, message);
    });
    on("note:awareness", ({ noteId, update }) => {
      if (typeof noteId === "string" && update instanceof Uint8Array && socket.rooms.has(noteRoom(noteId))) receiveAwareness(noteId, socket.id, update);
    });
    // Open tables: same rule as notes (whoever can see the space).
    const tableRoom = (tableId: string) => `table:${tableId}`;
    on("table:join", async ({ tableId }, ack) => {
      if (typeof ack !== "function") return;
      try {
        if (typeof tableId !== "string") throw new Error("bad table");
        if (!hasFeature(await activeCompany(companyId), "tables")) throw new Error("tables are off");
        await findVisibleTable({ sub: userId }, tableId);
        await socket.join(tableRoom(tableId));
        ack({ ok: true });
      } catch {
        ack({ ok: false, error: "Table not found" });
      }
    });
    on("table:leave", ({ tableId }) => {
      if (typeof tableId === "string") void socket.leave(tableRoom(tableId));
    });

    on("note:leave", ({ noteId }) => {
      if (typeof noteId !== "string") return;
      void socket.leave(noteRoom(noteId));
      void leaveNote(noteId, socket.id);
    });

    on("disconnect", async () => {
      void leaveAllNotes(socket.id);
      if (!io) return;
      if ((await io.in(userRoom(userId)).fetchSockets()).length === 0) io.to(room).emit("presence:changed", { userId, online: false });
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

/** To everyone online in the current company (e.g. "something in the spaces tree changed; refetch what you can see"). */
export function broadcast<E extends EventName>(event: E, ...args: Parameters<ServerToClientEvents[E]>) {
  emit(companyRoom(currentCompanyId()), event, ...args);
}

/** To everyone with this table open (they joined its room after a visibility check). */
export function emitToTable(tableId: string, change: TableChange, by: string) {
  emit(`table:${tableId}`, "table:changed", { tableId, change, by });
}

/** To everyone online in a given company (the platform console changing it). */
export function emitToCompany<E extends EventName>(companyId: string, event: E, ...args: Parameters<ServerToClientEvents[E]>) {
  emit(companyRoom(companyId), event, ...args);
}

/** A paused company: drop its live connections (they can't reconnect while it stays paused). */
export function disconnectCompany(companyId: string) {
  io?.in(companyRoom(companyId)).disconnectSockets(true);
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

/** Ids of people in the current company with at least one live connection. */
export async function onlineUserIds(): Promise<string[]> {
  if (!io) return [];
  const sockets = await io.in(companyRoom(currentCompanyId())).fetchSockets();
  return [...new Set(sockets.map((s) => s.data.userId))];
}

export async function closeRealtime() {
  await io?.close();
  io = null;
  redisClients.forEach((c) => c.disconnect());
  redisClients = [];
}
