import type { Prisma } from "@prisma/client";
import type { NotificationPayloads, NotificationType } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { notFound } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import type { EmailContent } from "../emails/templates";
import { toNotificationDTO } from "../mappers/notification.mapper";
import { sendEmail } from "./email.service";
import { emitToUser } from "../lib/realtime";
import { messageFor, pushToUser } from "./push.service";

/**
 * Records an in-app notification, pushes it to the person's phones/laptops (if they turned that on),
 * and, if they allow email, sends `email` too. Every notification in the app should go through here.
 */
export async function notify<T extends NotificationType>(
  userId: string,
  type: T,
  payload: NotificationPayloads[T],
  email?: EmailContent,
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.active) return;
  const notification = await prisma.notification.create({ data: { companyId: user.companyId, userId, type, payload: payload as Prisma.InputJsonValue } });
  emitToUser(userId, "notification:new", toNotificationDTO(notification)); // instant bell + toast
  await pushToUser(userId, messageFor(type, payload, user.timezone));
  if (email && user.emailNotifications) await sendEmail(user.email, email);
}

export async function list(auth: AccessClaims, { unreadOnly, limit }: { unreadOnly: boolean; limit: number }) {
  const rows = await prisma.notification.findMany({
    where: { userId: auth.sub, ...(unreadOnly && { readAt: null }) },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map(toNotificationDTO);
}

export function unreadCount(auth: AccessClaims) {
  return prisma.notification.count({ where: { userId: auth.sub, readAt: null } });
}

export async function markRead(auth: AccessClaims, id: string) {
  const { count } = await prisma.notification.updateMany({
    where: { id, userId: auth.sub, readAt: null },
    data: { readAt: new Date() },
  });
  if (!count && !(await prisma.notification.findFirst({ where: { id, userId: auth.sub } }))) throw notFound("Notification");
}

export async function markAllRead(auth: AccessClaims) {
  await prisma.notification.updateMany({ where: { userId: auth.sub, readAt: null }, data: { readAt: new Date() } });
}
