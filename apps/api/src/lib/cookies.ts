import type { Response } from "express";
import { env } from "./env";
import { ACCESS_TTL_SEC, REFRESH_TTL_SEC, type SessionTokens } from "./tokens";

export const ACCESS_COOKIE = "orbit_at";
export const REFRESH_COOKIE = "orbit_rt";
/** Non-secret flag so the web app's middleware can route signed-in users; real auth is always the API. */
export const SESSION_FLAG_COOKIE = "orbit_session";
const REFRESH_PATH = "/api/v1/auth";

export function setSessionCookies(res: Response, { accessToken, refreshToken }: SessionTokens) {
  const base = { httpOnly: true, sameSite: "lax" as const, secure: env.isProd };
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, path: "/", maxAge: ACCESS_TTL_SEC * 1000 });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, path: REFRESH_PATH, maxAge: REFRESH_TTL_SEC * 1000 });
  res.cookie(SESSION_FLAG_COOKIE, "1", { ...base, path: "/", maxAge: REFRESH_TTL_SEC * 1000 });
}

export function clearSessionCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { path: "/" });
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_PATH });
  res.clearCookie(SESSION_FLAG_COOKIE, { path: "/" });
}
