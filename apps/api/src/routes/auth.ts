import { Router } from "express";
import bcrypt from "bcryptjs";
import { acceptInviteSchema, loginSchema } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, parse } from "../lib/http";
import { clearSession, issueSession, REFRESH_COOKIE, sha256 } from "../lib/tokens";
import { toPublicUser } from "../lib/users";
import { requireAuth } from "../middleware/auth";

export const authRouter = Router();

authRouter.post("/login", async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  const ok = user?.passwordHash && user.active && (await bcrypt.compare(password, user.passwordHash));
  if (!user || !ok) throw new HttpError(401, "Invalid email or password", "invalid_credentials");

  await issueSession(res, user);
  res.json({ user: toPublicUser(user) });
});

authRouter.post("/refresh", async (req, res) => {
  const raw = req.cookies?.[REFRESH_COOKIE];
  if (!raw) {
    clearSession(res); // drop a stale session flag so the web app stops treating us as signed in
    throw new HttpError(401, "Not signed in", "unauthenticated");
  }

  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(raw) }, include: { user: true } });
  if (!stored || stored.expiresAt < new Date() || !stored.user.active) {
    clearSession(res);
    throw new HttpError(401, "Session expired", "unauthenticated");
  }
  if (stored.revokedAt) {
    // A rotated token was reused: likely stolen. Kill every session for this user.
    await prisma.refreshToken.updateMany({ where: { userId: stored.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    clearSession(res);
    throw new HttpError(401, "Session expired", "unauthenticated");
  }

  await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
  await issueSession(res, stored.user);
  res.json({ user: toPublicUser(stored.user) });
});

authRouter.post("/logout", async (req, res) => {
  const raw = req.cookies?.[REFRESH_COOKIE];
  if (raw) {
    await prisma.refreshToken.updateMany({ where: { tokenHash: sha256(raw) }, data: { revokedAt: new Date() } });
  }
  clearSession(res);
  res.status(204).end();
});

authRouter.post("/accept-invite", async (req, res) => {
  const { token, password } = parse(acceptInviteSchema, req.body);
  const user = await prisma.user.findUnique({ where: { inviteToken: sha256(token) } });
  if (!user || !user.inviteExpiry || user.inviteExpiry < new Date()) {
    throw new HttpError(400, "Invite link is invalid or expired", "invalid_invite");
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(password, 12), inviteToken: null, inviteExpiry: null },
  });
  await issueSession(res, updated);
  res.json({ user: toPublicUser(updated) });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth!.sub } });
  if (!user || !user.active) throw new HttpError(401, "Not signed in", "unauthenticated");
  res.json({ user: toPublicUser(user) });
});
