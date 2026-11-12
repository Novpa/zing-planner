import type { Project } from "@prisma/client";
import type { ProjectDTO } from "@orbit/shared";

export function toProjectDTO(project: Project, openTaskCount = 0): ProjectDTO {
  return {
    id: project.id,
    name: project.name,
    color: project.color,
    emoji: project.emoji,
    description: project.description,
    spaceId: project.spaceId,
    folderId: project.folderId,
    position: project.position,
    teamId: project.teamId,
    archived: project.archived,
    openTaskCount,
  };
}
