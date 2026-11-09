import { z } from "zod";

/** Start (or rejoin the live) call for a chat channel, or a call from a calendar block. */
export const startCallSchema = z
  .object({
    channelId: z.string().min(1).optional(),
    eventId: z.string().min(1).optional(),
    title: z.string().trim().min(1).max(120).optional(),
  })
  .refine((v) => !(v.channelId && v.eventId), "Pick a channel or an event, not both");
export type StartCallInput = z.input<typeof startCallSchema>;

export const listCallsQuerySchema = z.object({
  channelId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const completeRecordingSchema = z.object({ durationSec: z.number().int().min(0).max(24 * 3600) });

/** Browser recordings are uploaded in small sequential pieces so a closed tab loses seconds, not the call. */
export const RECORDING_CHUNK_MS = 5000;

export interface CallPersonDTO {
  id: string;
  name: string;
  avatarColor: string;
}

export interface RecordingDTO {
  id: string;
  callId: string;
  startedBy: CallPersonDTO;
  /** RECORDING while the host's browser is still uploading. */
  status: "RECORDING" | "READY" | "FAILED";
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  startedAt: string;
  endedAt: string | null;
  /** Stream/download URL (relative to /api/v1). */
  fileUrl: string;
}

export interface CallDTO {
  id: string;
  title: string;
  channelId: string | null;
  eventId: string | null;
  startedBy: CallPersonDTO;
  startedAt: string;
  endedAt: string | null;
  /** People currently in the call. */
  participants: CallPersonDTO[];
  /** Someone is recording right now: everyone in the call is told. */
  recording: { by: CallPersonDTO; startedAt: string } | null;
  recordings: RecordingDTO[];
}

/** What the browser needs to open the room on 8x8 (JaaS). */
export interface CallJoinDTO {
  domain: string;
  /** "<appId>/<room>" as the Jitsi iframe API expects. */
  roomName: string;
  jwt: string;
  scriptUrl: string;
  moderator: boolean;
}

export interface CallsStatusDTO {
  /** False until JaaS credentials are set on the server. */
  enabled: boolean;
}
