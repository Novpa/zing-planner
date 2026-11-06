import type { Prisma } from "@prisma/client";
import type { TimeEntryDTO } from "@orbit/shared";

export const timeEntryInclude = {
  task: { select: { id: true, title: true, project: { select: { id: true, name: true, color: true } } } },
} satisfies Prisma.TimeEntryInclude;

export type TimeEntryWithRelations = Prisma.TimeEntryGetPayload<{ include: typeof timeEntryInclude }>;

export const minutesBetween = (start: Date, end: Date) => Math.floor((end.getTime() - start.getTime()) / 60_000);

export function toTimeEntryDTO(entry: TimeEntryWithRelations): TimeEntryDTO {
  return {
    id: entry.id,
    userId: entry.userId,
    startedAt: entry.startedAt.toISOString(),
    endedAt: entry.endedAt?.toISOString() ?? null,
    durationMin: entry.endedAt ? minutesBetween(entry.startedAt, entry.endedAt) : null,
    source: entry.source,
    note: entry.note,
    taskId: entry.taskId,
    task: entry.task,
    eventId: entry.eventId,
  };
}
