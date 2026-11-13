import type { InviteUserInput, Role, UpdateProfileInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import { env } from "../lib/env";
import { randomToken, sha256 } from "../lib/tokens";
import { revokeAllSessions } from "./auth.service";
import { resyncUserReminders } from "./reminders.service";
import { queueGoogleJob } from "./google-calendar.service";
import { sendEmail } from "./email.service";
import { inviteEmail } from "../emails/templates";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AVATAR_COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

export function listActive() {
  return prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
}

export async function updateProfile(userId: string, data: UpdateProfileInput) {
  const before = await prisma.user.findUnique({ where: { id: userId }, select: { reminderLeadMin: true } });
  const user = await prisma.user.update({ where: { id: userId }, data });
  if (data.reminderLeadMin !== undefined && data.reminderLeadMin !== before?.reminderLeadMin) {
    await resyncUserReminders(userId);
    // Upcoming Orbit blocks already in Google get the new reminder time too.
    const upcoming = await prisma.event.findMany({ where: { ownerId: userId, source: { not: "google" }, externalId: { not: null }, startAt: { gt: new Date() } }, select: { id: true } });
    for (const e of upcoming) await queueGoogleJob({ type: "push", eventId: e.id });
  }
  return user;
}

/** Creates a pending user; returns the one-time invite URL (only its hash is stored). */
export async function invite(actorId: string, { email, name, role }: InviteUserInput) {
  const normalized = email.toLowerCase();
  if (await prisma.user.findUnique({ where: { email: normalized } })) {
    throw new HttpError(409, "A user with this email already exists", "email_taken");
  }
  const token = randomToken();
  const user = await prisma.user.create({
    data: {
      email: normalized,
      name,
      role,
      avatarColor: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
      inviteToken: sha256(token),
      inviteExpiry: new Date(Date.now() + INVITE_TTL_MS),
    },
  });
  const inviteUrl = `${env.webOrigin}/invite/${token}`;
  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
  await sendEmail(user.email, inviteEmail({ name, inviteUrl, invitedBy: actor?.name ?? "Your team" }));
  // Still returned so an admin can share it directly if the email goes astray.
  return { user, inviteUrl };
}

async function findUserOrThrow(id: string) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw notFound("User");
  return user;
}

export async function changeRole(actorId: string, targetId: string, role: Role) {
  if (targetId === actorId) throw new HttpError(400, "You can't change your own role", "self_role");
  await findUserOrThrow(targetId);
  return prisma.user.update({ where: { id: targetId }, data: { role } });
}

export async function deactivate(actorId: string, targetId: string) {
  if (targetId === actorId) throw new HttpError(400, "You can't deactivate yourself", "self_deactivate");
  await findUserOrThrow(targetId);
  await prisma.user.update({ where: { id: targetId }, data: { active: false } });
  await revokeAllSessions(targetId);
}
