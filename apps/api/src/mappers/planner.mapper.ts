import type { Planner, Prisma, Space, User } from "@prisma/client";
import type { EventDTO, PlannerDTO, PlannerTemplate, SpaceEventDTO } from "@orbit/shared";

export const plannerInclude = {
  createdBy: { select: { id: true, name: true } },
  spaces: { orderBy: { position: "asc" }, include: { space: { select: { id: true, name: true, emoji: true, color: true } } } },
} as const;

type PlannerWithRelations = Planner & {
  createdBy: Pick<User, "id" | "name"> | null;
  spaces: { space: Pick<Space, "id" | "name" | "emoji" | "color"> }[];
};

/** `visible` = the space ids the viewer can see; the others are left out. */
export function toPlannerDTO(p: PlannerWithRelations, visible: Set<string>, canManage: boolean): PlannerDTO {
  return {
    id: p.id,
    name: p.name,
    template: p.template as PlannerTemplate,
    spaces: p.spaces.filter((s) => visible.has(s.space.id)).map(({ space }) => ({ id: space.id, name: space.name, emoji: space.emoji, color: space.color })),
    createdBy: p.createdBy,
    canManage,
    updatedAt: p.updatedAt.toISOString(),
  };
}

export const spaceEventInclude = {
  createdBy: { select: { id: true, name: true, avatarColor: true } },
  task: {
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      project: { select: { id: true, name: true, color: true, folder: { select: { name: true } } } },
    },
  },
} satisfies Prisma.SpaceEventInclude;

type SpaceEventWithRelations = Prisma.SpaceEventGetPayload<{ include: typeof spaceEventInclude }>;

export function toSpaceEventDTO(e: SpaceEventWithRelations): SpaceEventDTO {
  const task = e.task && { ...e.task, project: e.task.project && { id: e.task.project.id, name: e.task.project.name, color: e.task.project.color, folderName: e.task.project.folder?.name ?? null } };
  return {
    id: e.id,
    spaceId: e.spaceId,
    title: e.task?.title ?? e.title,
    description: e.description,
    startAt: e.startAt.toISOString(),
    endAt: e.endAt.toISOString(),
    allDay: e.allDay,
    color: e.color,
    everyone: e.everyone,
    attendeeIds: e.attendeeIds,
    taskId: e.taskId,
    task,
    createdBy: e.createdBy,
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** On a personal calendar: shown like any block, in the space's color, but changed from the planner. */
export function toPersonalEventDTO(e: SpaceEventWithRelations & { space: { color: string } }): EventDTO {
  const dto = toSpaceEventDTO(e);
  const by = e.createdBy ?? { id: "", name: "", avatarColor: e.space.color };
  return {
    id: e.id,
    title: dto.title,
    description: e.description,
    startAt: dto.startAt,
    endAt: dto.endAt,
    allDay: e.allDay,
    color: e.color ?? e.space.color,
    ownerId: by.id,
    owner: by,
    source: "space",
    externalUrl: null,
    taskId: e.taskId,
    task: dto.task && { id: dto.task.id, title: dto.task.title, status: dto.task.status, priority: dto.task.priority, project: dto.task.project && { id: dto.task.project.id, name: dto.task.project.name, color: dto.task.project.color } },
    busy: false,
    readOnly: true,
  };
}
