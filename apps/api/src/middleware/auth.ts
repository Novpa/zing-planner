import type { Request, RequestHandler } from "express";
import type { Feature, Role } from "@orbit/shared";
import { HttpError } from "../lib/http";
import { ACCESS_COOKIE } from "../lib/cookies";
import { verifyAccess, type AccessClaims } from "../lib/tokens";
import { asCompany } from "../lib/tenant";
import { activeCompany, hasFeature, isSuperAdmin } from "../services/companies.service";

declare global {
  namespace Express {
    interface Request {
      auth?: AccessClaims;
    }
  }
}

/** The signed-in caller; use in controllers behind `requireAuth`. */
export function getAuth(req: Request): AccessClaims {
  if (!req.auth) throw new HttpError(401, "Not signed in", "unauthenticated");
  return req.auth;
}

/** Signed in, with an active company; the rest of the request runs inside that company (lib/tenant.ts). */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token = req.cookies?.[ACCESS_COOKIE];
  if (!token) throw new HttpError(401, "Not signed in", "unauthenticated");
  let claims: AccessClaims;
  try {
    claims = verifyAccess(token);
  } catch {
    throw new HttpError(401, "Session expired", "token_expired");
  }
  // Tokens from before companies existed: refreshing gets one with the company in it.
  if (!claims.companyId) throw new HttpError(401, "Session expired", "token_expired");
  await activeCompany(claims.companyId);
  req.auth = claims;
  asCompany(claims.companyId, next);
};

/** The platform owner only (companies console); checked on every call, so removing the flag works at once. */
export const requireSuperAdmin: RequestHandler = async (req, _res, next) => {
  if (!(await isSuperAdmin(getAuth(req).sub))) throw new HttpError(403, "Not allowed", "forbidden");
  next();
};

/** A feature the platform owner can switch off per company; off means it isn't there at all. */
export const requireFeature =
  (feature: Feature): RequestHandler =>
  async (req, _res, next) => {
    const company = await activeCompany(getAuth(req).companyId);
    if (!hasFeature(company, feature)) throw new HttpError(403, "This isn't available for your company", "feature_disabled");
    next();
  };

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) throw new HttpError(403, "Not allowed", "forbidden");
    next();
  };
