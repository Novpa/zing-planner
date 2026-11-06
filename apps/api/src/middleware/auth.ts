import type { RequestHandler } from "express";
import type { Role } from "@orbit/shared";
import { HttpError } from "../lib/http";
import { ACCESS_COOKIE, verifyAccess, type AccessClaims } from "../lib/tokens";

declare global {
  namespace Express {
    interface Request {
      auth?: AccessClaims;
    }
  }
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  const token = req.cookies?.[ACCESS_COOKIE];
  if (!token) throw new HttpError(401, "Not signed in", "unauthenticated");
  try {
    req.auth = verifyAccess(token);
  } catch {
    throw new HttpError(401, "Session expired", "token_expired");
  }
  next();
};

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) throw new HttpError(403, "Not allowed", "forbidden");
    next();
  };
