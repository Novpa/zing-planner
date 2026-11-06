import type { InviteUserInput, Role, UpdateProfileInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, notFound } from "../lib/http";
import { env } from "../lib/env";
import { randomToken, sha256 } from "../lib/tokens";
import { revokeAllSessions } from "./auth.service";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AVATAR_COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

export function listActive() {
  return prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
}

export function updateProfile(userId: string, data: UpdateProfileInput) {
  return prisma.user.update({ where: { id: userId }, data });
}

/** Creates a pending user; returns the one-time invite URL (only its hash is stored). */
export async function invite({ email, name, role }: InviteUserInput) {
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
  // Email delivery comes with the reminders milestone; until then the admin shares the link.
  return { user, inviteUrl: `${env.webOrigin}/invite/${token}` };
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
