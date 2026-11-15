import type { Prisma } from "@prisma/client";
import type { EventDTO } from "@orbit/shared";

export const eventInclude = {
  owner: { select: { id: true, name: true, avatarColor: true } },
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
    description: event.description,
    startAt: event.startAt.toISOString(),
    endAt: event.endAt.toISOString(),
    allDay: event.allDay,
    color: event.color,
    ownerId: event.ownerId,
    source: event.source,
    externalUrl: event.externalUrl,
    taskId: event.taskId,
    task: event.task,
    owner: event.owner,
    busy: false,
  };
}

/** Viewing someone else's calendar: keep the time, hide what it is. */
export function toBusyDTO(event: EventWithRelations): EventDTO {
  return { ...toEventDTO(event), title: "Busy", description: null, color: null, externalUrl: null, taskId: null, task: null, busy: true };
}
