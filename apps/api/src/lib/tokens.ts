import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import type { Response } from "express";
import type { Role } from "@orbit/shared";
import { env } from "./env";
import { prisma } from "./prisma";

export const ACCESS_COOKIE = "orbit_at";
export const REFRESH_COOKIE = "orbit_rt";
/** Non-secret flag so the web app's middleware can route signed-in users; real auth is always the API. */
export const SESSION_FLAG_COOKIE = "orbit_session";
const ACCESS_TTL_SEC = 15 * 60;
const REFRESH_TTL_SEC = 7 * 24 * 60 * 60;

export interface AccessClaims {
  sub: string;
  role: Role;
}

export const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
export const randomToken = () => crypto.randomBytes(32).toString("base64url");

export function verifyAccess(token: string): AccessClaims {
  return jwt.verify(token, env.jwtAccessSecret) as AccessClaims;
}

/** Issues a new access + refresh pair and sets both as httpOnly cookies. */
export async function issueSession(res: Response, user: { id: string; role: Role }) {
  const accessToken = jwt.sign({ sub: user.id, role: user.role } satisfies AccessClaims, env.jwtAccessSecret, {
    expiresIn: ACCESS_TTL_SEC,
  });
  const refreshToken = randomToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });

  const base = { httpOnly: true, sameSite: "lax" as const, secure: env.isProd };
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, path: "/", maxAge: ACCESS_TTL_SEC * 1000 });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, path: "/api/v1/auth", maxAge: REFRESH_TTL_SEC * 1000 });
  res.cookie(SESSION_FLAG_COOKIE, "1", { ...base, path: "/", maxAge: REFRESH_TTL_SEC * 1000 });
}

export function clearSession(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { path: "/" });
  res.clearCookie(REFRESH_COOKIE, { path: "/api/v1/auth" });
  res.clearCookie(SESSION_FLAG_COOKIE, { path: "/" });
}
