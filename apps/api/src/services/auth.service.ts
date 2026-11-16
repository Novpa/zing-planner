import bcrypt from "bcryptjs";
import type { User } from "@prisma/client";
import type { AcceptInviteInput, LoginInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError } from "../lib/http";
import { randomToken, REFRESH_TTL_SEC, sha256, signAccess, type SessionTokens } from "../lib/tokens";

const unauthenticated = (message = "Session expired") => new HttpError(401, message, "unauthenticated");

/**
 * How long a just-rotated refresh token still works. A laptop waking from sleep fires several refreshes
 * at once (every open tab, the service worker) with the same token; only the first rotates it. The rest
 * arrive moments later and must not be mistaken for a stolen token, which would log the person out.
 */
const REUSE_GRACE_MS = 30_000;

async function issueSession(user: Pick<User, "id" | "role">) {
  const refreshToken = randomToken();
  const row = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });
  return { id: row.id, tokens: { accessToken: signAccess({ sub: user.id, role: user.role }), refreshToken } satisfies SessionTokens };
}

/** Issues an access token and persists a new (hashed) refresh token. */
export async function createSession(user: Pick<User, "id" | "role">): Promise<SessionTokens> {
  return (await issueSession(user)).tokens;
}

export async function login({ email, password }: LoginInput) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  const ok = user?.passwordHash && user.active && (await bcrypt.compare(password, user.passwordHash));
  if (!user || !ok) throw new HttpError(401, "Invalid email or password", "invalid_credentials");
  return { user, tokens: await createSession(user) };
}

/** Rotates a refresh token. Reusing an already-rotated token revokes every session for that user. */
export async function refresh(rawRefreshToken: string | undefined) {
  if (!rawRefreshToken) throw unauthenticated("Not signed in");

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(rawRefreshToken) },
    include: { user: true },
  });
  if (!stored || stored.expiresAt < new Date() || !stored.user.active) throw unauthenticated();
  if (stored.revokedAt) {
    // The same browser refreshing twice at once (tabs waking up together): fine, while its replacement is still live.
    if (stored.replacedById && Date.now() - stored.revokedAt.getTime() < REUSE_GRACE_MS) {
      const replacement = await prisma.refreshToken.findUnique({ where: { id: stored.replacedById } });
      if (replacement && !replacement.revokedAt && replacement.expiresAt > new Date()) return { user: stored.user, tokens: await createSession(stored.user) };
    }
    // Otherwise a rotated token was reused well after the fact (or after logging out): likely stolen.
    await revokeAllSessions(stored.userId);
    throw unauthenticated();
  }

  const next = await issueSession(stored.user);
  await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date(), replacedById: next.id } });
  return { user: stored.user, tokens: next.tokens };
}

export async function logout(rawRefreshToken: string | undefined) {
  if (!rawRefreshToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: sha256(rawRefreshToken) },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessions(userId: string) {
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function acceptInvite({ token, password }: AcceptInviteInput) {
  const user = await prisma.user.findUnique({ where: { inviteToken: sha256(token) } });
  if (!user || !user.inviteExpiry || user.inviteExpiry < new Date()) {
    throw new HttpError(400, "Invite link is invalid or expired", "invalid_invite");
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(password, 12), inviteToken: null, inviteExpiry: null },
  });
  return { user: updated, tokens: await createSession(updated) };
}

export async function getActiveUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.active) throw unauthenticated("Not signed in");
  return user;
}
