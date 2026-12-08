import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import type { Role } from "@orbit/shared";
import { env } from "./env";

export const ACCESS_TTL_SEC = 15 * 60;
/** Sliding: every refresh starts a new 30 days, so anyone who opens the app at least monthly stays signed in. */
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;

export interface AccessClaims {
  sub: string;
  role: Role;
  /** Every request runs inside this company (lib/tenant.ts). */
  companyId: string;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

export const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
export const randomToken = () => crypto.randomBytes(32).toString("base64url");

export function signAccess(claims: AccessClaims): string {
  return jwt.sign(claims, env.jwtAccessSecret, { expiresIn: ACCESS_TTL_SEC });
}

/** Websockets may live on another domain than the web app (no shared cookie), so they log in with this instead. */
const SOCKET_TTL_SEC = 2 * 60;
/** Its own key, so a socket token (readable by page scripts) can never pass as an API session, or vice versa. */
const socketSecret = () => crypto.createHmac("sha256", env.jwtAccessSecret).update("orbit-socket-token").digest();

export function signSocketToken(userId: string): string {
  return jwt.sign({ sub: userId }, socketSecret(), { expiresIn: SOCKET_TTL_SEC, audience: "socket" });
}

export function verifySocketToken(token: string): string {
  return (jwt.verify(token, socketSecret(), { audience: "socket" }) as { sub: string }).sub;
}

export function verifyAccess(token: string): AccessClaims {
  return jwt.verify(token, env.jwtAccessSecret) as AccessClaims;
}
