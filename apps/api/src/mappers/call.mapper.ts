import type { Call, CallParticipant, CallRecording, User } from "@prisma/client";
import type { CallDTO, RecordingDTO } from "@orbit/shared";

const person = { select: { id: true, name: true, avatarColor: true } } as const;
type Person = Pick<User, "id" | "name" | "avatarColor">;

export const callInclude = {
  startedBy: person,
  participants: { where: { leftAt: null }, include: { user: person }, orderBy: { joinedAt: "asc" } },
  recordings: { include: { startedBy: person }, orderBy: { startedAt: "asc" } },
} as const;

export const recordingInclude = { startedBy: person } as const;

type RecordingWithPerson = CallRecording & { startedBy: Person };
export type CallWithDetails = Call & {
  startedBy: Person;
  participants: (CallParticipant & { user: Person })[];
  recordings: RecordingWithPerson[];
};

export function toRecordingDTO(r: RecordingWithPerson): RecordingDTO {
  return {
    id: r.id,
    callId: r.callId,
    startedBy: r.startedBy,
    status: r.status,
    mimeType: r.mimeType,
    sizeBytes: Number(r.sizeBytes),
    durationSec: r.durationSec,
    startedAt: r.startedAt.toISOString(),
    endedAt: r.endedAt?.toISOString() ?? null,
    fileUrl: `/calls/recordings/${r.id}/file`,
  };
}

export function toCallDTO(c: CallWithDetails): CallDTO {
  const live = c.recordings.find((r) => r.status === "RECORDING");
  return {
    id: c.id,
    title: c.title,
    channelId: c.channelId,
    eventId: c.eventId,
    startedBy: c.startedBy,
    startedAt: c.startedAt.toISOString(),
    endedAt: c.endedAt?.toISOString() ?? null,
    participants: c.participants.map((p) => p.user),
    recording: live ? { by: live.startedBy, startedAt: live.startedAt.toISOString() } : null,
    recordings: c.recordings.filter((r) => r.status !== "FAILED").map(toRecordingDTO),
  };
}
