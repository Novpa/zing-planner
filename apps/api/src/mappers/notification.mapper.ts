import type { Notification } from "@prisma/client";
import type { NotificationDTO } from "@orbit/shared";

export function toNotificationDTO(n: Notification): NotificationDTO {
  return {
    id: n.id,
    type: n.type,
    payload: n.payload,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  } as NotificationDTO;
}
