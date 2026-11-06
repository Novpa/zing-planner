import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import type { Role } from "@orbit/shared";
import { env } from "./env";

export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 7 * 24 * 60 * 60;

export interface AccessClaims {
  sub: string;
  role: Role;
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

export function verifyAccess(token: string): AccessClaims {
  return jwt.verify(token, env.jwtAccessSecret) as AccessClaims;
}
