import type { Prisma } from "@prisma/client";
import type { EventDTO } from "@orbit/shared";

export const eventInclude = {
  task: {
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      project: { select: { id: true, name: true, color: true } },
    },
  },
} satisfies Prisma.EventInclude;

export type EventWithRelations = Prisma.EventGetPayload<{ include: typeof eventInclude }>;

export function toEventDTO(event: EventWithRelations): EventDTO {
  return {
    id: event.id,
    title: event.title,
    startAt: event.startAt.toISOString(),
    endAt: event.endAt.toISOString(),
    allDay: event.allDay,
    color: event.color,
    ownerId: event.ownerId,
    source: event.source,
    externalUrl: event.externalUrl,
    taskId: event.taskId,
    task: event.task,
  };
}
