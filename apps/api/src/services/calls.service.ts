import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import type { CallDTO, CallJoinDTO, RecordingDTO, StartCallInput } from "@orbit/shared";
import { env } from "../lib/env";
import { HttpError, notFound } from "../lib/http";
import { JAAS_DOMAIN, jaasConfig, jaasRoomName, jaasScriptUrl, signJaasToken } from "../lib/jaas";
import { prisma } from "../lib/prisma";
import { emitToChannel, emitToUser } from "../lib/realtime";
import { appendRecordingChunk, recordingPath, removeRecordingFile } from "../lib/recordings-storage";
import type { AccessClaims } from "../lib/tokens";
import { callInclude, recordingInclude, toCallDTO, toRecordingDTO, type CallWithDetails } from "../mappers/call.mapper";
import * as chatService from "./chat.service";
import { pushToUser } from "./push.service";

/** The call page pings every ~25s; someone silent for this long has closed the tab or lost connection. */
export const PARTICIPANT_TIMEOUT_MS = 75_000;
/** A recording that stops receiving chunks this long is closed with what was uploaded. */
export const RECORDING_TIMEOUT_MS = 2 * 60_000;
/** A call nobody ever joined (e.g. the starter closed the tab right away) ends after this. */
const UNJOINED_CALL_MS = 2 * 60_000;

const RECORDING_TYPES: Record<string, string> = { "video/webm": "webm", "video/mp4": "mp4", "audio/webm": "weba" };

export const callsEnabled = () => !!jaasConfig();

/** Calls in DMs are private to the two people; every other call is open to anyone in the company with the link. */
async function canSee(auth: AccessClaims, call: { channelId: string | null }) {
  if (!call.channelId || auth.role === "ADMIN") return true;
  const channel = await prisma.channel.findUnique({
    where: { id: call.channelId },
    select: { type: true, members: { where: { userId: auth.sub }, select: { userId: true } } },
  });
  return !channel || channel.type === "PUBLIC" || channel.members.length > 0;
}

async function loadCall(auth: AccessClaims, id: string): Promise<CallWithDetails> {
  const call = await prisma.call.findUnique({ where: { id }, include: callInclude });
  if (!call || !(await canSee(auth, call))) throw notFound("Call");
  return call;
}

async function reload(id: string) {
  return toCallDTO(await prisma.call.findUniqueOrThrow({ where: { id }, include: callInclude }));
}

/** Tell everyone who can see the call. Channel calls go to the channel; others to the people involved. */
async function broadcast(dto: CallDTO) {
  if (dto.channelId) {
    emitToChannel(dto.channelId, "call:updated", dto);
    return;
  }
  const people = await prisma.callParticipant.findMany({ where: { callId: dto.id }, select: { userId: true } });
  new Set([dto.startedBy.id, ...people.map((p) => p.userId)]).forEach((id) => emitToUser(id, "call:updated", dto));
}

async function publish(callId: string) {
  const dto = await reload(callId);
  await broadcast(dto);
  return dto;
}

function liveCallWhere(input: { channelId?: string; eventId?: string }): Prisma.CallWhereInput {
  return { endedAt: null, ...(input.channelId ? { channelId: input.channelId } : { eventId: input.eventId }) };
}

/**
 * Starts a call, or returns the call already live in that channel / for that block, so two
 * people pressing "Call" at once end up in the same room.
 */
export async function startCall(auth: AccessClaims, input: StartCallInput): Promise<{ call: CallDTO; created: boolean }> {
  if (!callsEnabled()) throw new HttpError(503, "Video calls aren't set up yet", "calls_disabled");
  const me = await prisma.user.findUniqueOrThrow({ where: { id: auth.sub }, select: { name: true } });
  let title = input.title ?? `${me.name}'s call`;
  let ringIds: string[] = [];

  if (input.channelId) {
    const channel = await prisma.channel.findUnique({
      where: { id: input.channelId },
      include: { members: { include: { user: { select: { id: true, name: true, active: true } } } } },
    });
    const isMember = channel?.members.some((m) => m.userId === auth.sub);
    if (!channel || (channel.type === "DIRECT" && !isMember)) throw notFound("Channel");
    if (!isMember) throw new HttpError(403, "Join this channel first", "not_a_member");
    title =
      channel.type === "DIRECT"
        ? channel.members.map((m) => m.user.name.split(" ")[0]).sort().join(" & ")
        : `#${channel.name}`;
    ringIds = channel.members.filter((m) => m.userId !== auth.sub && m.user.active).map((m) => m.userId);
  } else if (input.eventId) {
    const event = await prisma.event.findFirst({ where: { id: input.eventId, ownerId: auth.sub } });
    if (!event) throw notFound("Event");
    title = event.title;
  }

  if (input.channelId || input.eventId) {
    const live = await prisma.call.findFirst({ where: liveCallWhere(input) });
    if (live) return { call: await reload(live.id), created: false };
  }

  let id: string;
  try {
    ({ id } = await prisma.call.create({
      data: {
        title,
        roomName: `orbit-${crypto.randomBytes(12).toString("hex")}`,
        channelId: input.channelId ?? null,
        eventId: input.eventId ?? null,
        startedById: auth.sub,
      },
    }));
  } catch (err) {
    // Someone else started one a moment ago (partial unique index): join theirs.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    const live = await prisma.call.findFirstOrThrow({ where: liveCallWhere(input) });
    return { call: await reload(live.id), created: false };
  }

  if (input.channelId) await chatService.sendMessage(auth, input.channelId, `📹 Started a video call: ${env.webOrigin}/calls/${id}`);
  const call = await publish(id);
  ringIds.forEach((userId) => emitToUser(userId, "call:ringing", call));
  // Ring phones and laptops too, even with Zing Planner closed. Not awaited: starting the call shouldn't wait on push services.
  const ringBody = call.title.startsWith("#") ? `Started a call in ${call.title}` : "is calling you";
  for (const userId of ringIds) {
    void pushToUser(userId, { title: me.name, body: ringBody, url: `/calls/${call.id}`, tag: `call-${call.id}`, requireInteraction: true }).catch(() => {});
  }
  return { call, created: true };
}

export async function listCalls(auth: AccessClaims, { channelId, limit }: { channelId?: string; limit: number }) {
  const visible: Prisma.CallWhereInput =
    auth.role === "ADMIN"
      ? {}
      : { OR: [{ channelId: null }, { channel: { type: "PUBLIC" } }, { channel: { members: { some: { userId: auth.sub } } } }] };
  const calls = await prisma.call.findMany({
    where: { ...visible, ...(channelId && { channelId }) },
    include: callInclude,
    orderBy: { startedAt: "desc" },
    take: limit,
  });
  return calls.map(toCallDTO);
}

export async function getCall(auth: AccessClaims, id: string) {
  return toCallDTO(await loadCall(auth, id));
}

/** Marks the caller as in the call and hands back a signed room token for 8x8. */
export async function joinCall(auth: AccessClaims, id: string): Promise<CallJoinDTO> {
  const config = jaasConfig();
  if (!config) throw new HttpError(503, "Video calls aren't set up yet", "calls_disabled");
  const call = await loadCall(auth, id);
  if (call.endedAt) throw new HttpError(409, "This call has ended", "call_ended");
  const me = await prisma.user.findUniqueOrThrow({ where: { id: auth.sub }, select: { id: true, name: true, email: true } });

  const wasIn = call.participants.some((p) => p.userId === auth.sub);
  const now = new Date();
  await prisma.callParticipant.upsert({
    where: { callId_userId: { callId: id, userId: auth.sub } },
    create: { callId: id, userId: auth.sub },
    update: { leftAt: null, lastSeenAt: now },
  });
  if (!wasIn) await publish(id);

  const moderator = call.startedById === auth.sub || auth.role !== "MEMBER";
  return {
    domain: JAAS_DOMAIN,
    roomName: jaasRoomName(config, call.roomName),
    jwt: signJaasToken(config, call.roomName, { ...me, moderator }),
    scriptUrl: jaasScriptUrl(config),
    moderator,
  };
}

/** Called every ~25s by an open call page. */
export async function heartbeat(auth: AccessClaims, id: string) {
  const call = await loadCall(auth, id);
  if (call.endedAt) throw new HttpError(409, "This call has ended", "call_ended");
  const { count } = await prisma.callParticipant.updateMany({
    where: { callId: id, userId: auth.sub },
    data: { lastSeenAt: new Date(), leftAt: null },
  });
  if (count === 0) throw new HttpError(409, "Join the call first", "not_in_call");
  // Came back after being timed out (e.g. laptop slept): show them again.
  if (!call.participants.some((p) => p.userId === auth.sub)) await publish(id);
}

export async function leaveCall(auth: AccessClaims, id: string) {
  const call = await loadCall(auth, id);
  await prisma.callParticipant.updateMany({ where: { callId: id, userId: auth.sub, leftAt: null }, data: { leftAt: new Date() } });
  if (call.endedAt) return;
  await endIfEmpty(id);
}

async function endIfEmpty(callId: string) {
  const remaining = await prisma.callParticipant.count({ where: { callId, leftAt: null } });
  if (remaining > 0) {
    await publish(callId);
    return;
  }
  // updateMany so a concurrent leave/sweep doesn't announce the end twice.
  const { count } = await prisma.call.updateMany({ where: { id: callId, endedAt: null }, data: { endedAt: new Date() } });
  if (count) await publish(callId);
}

/** Background tick: time out silent participants, end empty calls, close abandoned recordings. */
export async function sweepCalls(now = new Date()) {
  const stale = await prisma.callParticipant.findMany({
    where: { leftAt: null, lastSeenAt: { lt: new Date(now.getTime() - PARTICIPANT_TIMEOUT_MS) } },
    select: { callId: true, userId: true, lastSeenAt: true },
  });
  for (const p of stale) {
    await prisma.callParticipant.updateMany({ where: { callId: p.callId, userId: p.userId, leftAt: null }, data: { leftAt: p.lastSeenAt } });
  }
  const unjoined = await prisma.call.findMany({
    where: { endedAt: null, startedAt: { lt: new Date(now.getTime() - UNJOINED_CALL_MS) }, participants: { none: { leftAt: null } } },
    select: { id: true },
  });
  for (const callId of new Set([...stale.map((p) => p.callId), ...unjoined.map((c) => c.id)])) {
    const call = await prisma.call.findUnique({ where: { id: callId }, select: { endedAt: true } });
    if (call && !call.endedAt) await endIfEmpty(callId);
  }

  const abandoned = await prisma.callRecording.findMany({
    where: { status: "RECORDING", lastChunkAt: { lt: new Date(now.getTime() - RECORDING_TIMEOUT_MS) } },
  });
  for (const r of abandoned) await finishRecording(r.id, r.chunkCount > 0 ? "READY" : "FAILED", r.lastChunkAt);
  return { participantsTimedOut: stale.length, recordingsClosed: abandoned.length };
}

// ── Recordings ───────────────────────────────────────────────────────────────

export async function startRecording(auth: AccessClaims, callId: string, mimeType: string): Promise<RecordingDTO> {
  const call = await loadCall(auth, callId);
  if (call.endedAt) throw new HttpError(409, "This call has ended", "call_ended");
  if (!call.participants.some((p) => p.userId === auth.sub)) throw new HttpError(409, "Join the call first", "not_in_call");
  const live = call.recordings.find((r) => r.status === "RECORDING");
  if (live) throw new HttpError(409, `${live.startedBy.name} is already recording this call`, "already_recording");
  const ext = RECORDING_TYPES[mimeType.split(";")[0].trim().toLowerCase()];
  if (!ext) throw new HttpError(400, "Unsupported recording format", "bad_format");

  const id = crypto.randomUUID();
  const recording = await prisma.callRecording.create({
    data: { id, callId, startedById: auth.sub, mimeType, storageKey: `${callId}/${id}.${ext}` },
    include: recordingInclude,
  });
  await publish(callId);
  return toRecordingDTO(recording);
}

async function ownRecording(auth: AccessClaims, id: string) {
  const recording = await prisma.callRecording.findFirst({ where: { id, startedById: auth.sub } });
  if (!recording) throw notFound("Recording");
  return recording;
}

/**
 * Appends piece `seq` of a recording. Pieces must arrive in order (the browser uploads one at a
 * time); a repeat of an already-stored piece is ignored so retries are safe.
 */
export async function appendChunk(auth: AccessClaims, id: string, seq: number, data: Buffer) {
  const recording = await ownRecording(auth, id);
  if (seq < recording.chunkCount) return { chunkCount: recording.chunkCount };
  if (recording.status !== "RECORDING") throw new HttpError(409, "This recording has already finished", "recording_closed");
  if (seq > recording.chunkCount) throw new HttpError(409, `Expected piece ${recording.chunkCount}`, "out_of_order");
  if (!data.length) throw new HttpError(400, "Empty piece", "empty_chunk");

  await appendRecordingChunk(recording.storageKey, data);
  await prisma.callRecording.update({
    where: { id },
    data: { chunkCount: { increment: 1 }, sizeBytes: { increment: data.length }, lastChunkAt: new Date() },
  });
  return { chunkCount: seq + 1 };
}

export async function completeRecording(auth: AccessClaims, id: string, durationSec: number): Promise<RecordingDTO> {
  const recording = await ownRecording(auth, id);
  if (recording.status === "RECORDING") {
    await prisma.callRecording.update({ where: { id }, data: { durationSec } });
    await finishRecording(id, recording.chunkCount > 0 ? "READY" : "FAILED", new Date());
  }
  return toRecordingDTO(await prisma.callRecording.findUniqueOrThrow({ where: { id }, include: recordingInclude }));
}

async function finishRecording(id: string, status: "READY" | "FAILED", endedAt: Date) {
  const { count } = await prisma.callRecording.updateMany({ where: { id, status: "RECORDING" }, data: { status, endedAt } });
  if (!count) return;
  const recording = await prisma.callRecording.findUniqueOrThrow({ where: { id } });
  if (status === "FAILED") await removeRecordingFile(recording.storageKey);
  await publish(recording.callId);
}

export async function recordingFile(auth: AccessClaims, id: string) {
  const recording = await prisma.callRecording.findUnique({ where: { id }, include: { call: { select: { channelId: true, title: true } } } });
  if (!recording || recording.status === "FAILED" || !(await canSee(auth, recording.call))) throw notFound("Recording");
  const ext = recording.storageKey.split(".").pop();
  const day = recording.startedAt.toISOString().slice(0, 10);
  const safeTitle = recording.call.title.replace(/[^\w\- &]+/g, "").trim() || "call";
  return { path: recordingPath(recording.storageKey), mimeType: recording.mimeType, filename: `${safeTitle} ${day}.${ext}` };
}

export async function deleteRecording(auth: AccessClaims, id: string) {
  const recording = await prisma.callRecording.findUnique({ where: { id } });
  if (!recording || (recording.startedById !== auth.sub && auth.role !== "ADMIN")) throw notFound("Recording");
  if (recording.status === "RECORDING") throw new HttpError(409, "Stop the recording first", "still_recording");
  await prisma.callRecording.delete({ where: { id } });
  await removeRecordingFile(recording.storageKey);
  await publish(recording.callId);
}
