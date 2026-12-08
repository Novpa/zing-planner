import bcrypt from "bcryptjs";
import type { User } from "@prisma/client";
import type { AcceptInviteInput, LoginInput } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError } from "../lib/http";
import { asSystem } from "../lib/tenant";
import { activeCompany } from "./companies.service";
import { randomToken, REFRESH_TTL_SEC, sha256, signAccess, type SessionTokens } from "../lib/tokens";

const unauthenticated = (message = "Session expired") => new HttpError(401, message, "unauthenticated");

/**
 * How long a just-rotated refresh token still works alongside its replacement. A laptop waking from sleep
 * fires several refreshes at once (every open tab, the service worker) with the same token; only the first
 * rotates it. The rest arrive moments later and must not be mistaken for a stolen token.
 */
const REUSE_GRACE_MS = 30_000;

type SessionUser = Pick<User, "id" | "role" | "companyId">;

async function issueSession(user: SessionUser) {
  const refreshToken = randomToken();
  const row = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });
  return { id: row.id, tokens: { accessToken: signAccess({ sub: user.id, role: user.role, companyId: user.companyId }), refreshToken } satisfies SessionTokens };
}

/** Issues an access token and persists a new (hashed) refresh token. */
export async function createSession(user: SessionUser): Promise<SessionTokens> {
  await activeCompany(user.companyId); // a paused company can't sign in
  return (await issueSession(user)).tokens;
}

// Signing in happens before anyone's company is known: the user's own row says which it is.
export async function login({ email, password }: LoginInput) {
  const user = await asSystem(() => prisma.user.findUnique({ where: { email: email.toLowerCase() } }));
  const ok = user?.passwordHash && user.active && (await bcrypt.compare(password, user.passwordHash));
  if (!user || !ok) throw new HttpError(401, "Invalid email or password", "invalid_credentials");
  return { user, tokens: await createSession(user) };
}

/** Rotates a refresh token. Reusing an already-rotated token revokes every session for that user. */
export async function refresh(rawRefreshToken: string | undefined) {
  if (!rawRefreshToken) throw unauthenticated("Not signed in");

  const stored = await asSystem(() =>
    prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawRefreshToken) },
      include: { user: true },
    }),
  );
  if (!stored || stored.expiresAt < new Date() || !stored.user.active) throw unauthenticated();
  if (stored.revokedAt) {
    const replacement = stored.replacedById ? await prisma.refreshToken.findUnique({ where: { id: stored.replacedById } }) : null;
    // Its replacement was never used, so whoever holds this token never got the new one.
    if (replacement && !replacement.revokedAt && replacement.expiresAt > new Date()) {
      // Tabs waking up together: the other tab may hold the replacement, so both stay valid.
      if (Date.now() - stored.revokedAt.getTime() < REUSE_GRACE_MS) return { user: stored.user, tokens: await createSession(stored.user) };
      // A phone app closed, or out of signal, while its refresh was answered: the new token never arrived.
      // Retire the lost one and continue the chain, instead of signing the person out.
      const next = await issueSession(stored.user);
      await prisma.refreshToken.update({ where: { id: replacement.id }, data: { revokedAt: new Date() } });
      await prisma.refreshToken.update({ where: { id: stored.id }, data: { replacedById: next.id } });
      return { user: stored.user, tokens: next.tokens };
    }
    // The newer token was already used (or the person logged out): an old token coming back is likely stolen.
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
  const user = await asSystem(() => prisma.user.findUnique({ where: { inviteToken: sha256(token) } }));
  if (!user || !user.inviteExpiry || user.inviteExpiry < new Date()) {
    throw new HttpError(400, "Invite link is invalid or expired", "invalid_invite");
  }
  const passwordHash = await bcrypt.hash(password, 12);
  // A password reset (they had one already): other devices are signed out with the old password.
  if (user.passwordHash) await revokeAllSessions(user.id);
  const updated = await asSystem(() =>
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, inviteToken: null, inviteExpiry: null },
    }),
  );
  return { user: updated, tokens: await createSession(updated) };
}

export async function getActiveUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.active) throw unauthenticated("Not signed in");
  return user;
}

/** The signed-in person with their company, for the app's "me". */
export async function me(userId: string) {
  const user = await getActiveUser(userId);
  return { user, company: await activeCompany(user.companyId) };
}
