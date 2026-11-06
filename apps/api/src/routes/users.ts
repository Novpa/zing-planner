import { Router } from "express";
import { z } from "zod";
import { inviteUserSchema, roleSchema, updateProfileSchema } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, parse } from "../lib/http";
import { randomToken, sha256 } from "../lib/tokens";
import { toPublicUser } from "../lib/users";
import { env } from "../lib/env";
import { requireAuth, requireRole } from "../middleware/auth";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const idParams = z.object({ id: z.string().min(1) });
const AVATAR_COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

export const usersRouter = Router();
usersRouter.use(requireAuth);

// Everyone can list active colleagues (needed for assigning tasks).
usersRouter.get("/", async (_req, res) => {
  const users = await prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  res.json({ users: users.map(toPublicUser) });
});

usersRouter.patch("/me", async (req, res) => {
  const data = parse(updateProfileSchema, req.body);
  const user = await prisma.user.update({ where: { id: req.auth!.sub }, data });
  res.json({ user: toPublicUser(user) });
});

usersRouter.post("/invite", requireRole("ADMIN"), async (req, res) => {
  const { email, name, role } = parse(inviteUserSchema, req.body);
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
  res.status(201).json({ user: toPublicUser(user), inviteUrl: `${env.webOrigin}/invite/${token}` });
});

usersRouter.patch("/:id/role", requireRole("ADMIN"), async (req, res) => {
  const { id } = parse(idParams, req.params);
  const { role } = parse(z.object({ role: roleSchema }), req.body);
  if (id === req.auth!.sub) throw new HttpError(400, "You can't change your own role", "self_role");
  const user = await prisma.user.update({ where: { id }, data: { role } });
  res.json({ user: toPublicUser(user) });
});

usersRouter.delete("/:id", requireRole("ADMIN"), async (req, res) => {
  const { id } = parse(idParams, req.params);
  if (id === req.auth!.sub) throw new HttpError(400, "You can't deactivate yourself", "self_deactivate");
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { active: false } }),
    prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  res.status(204).end();
});
