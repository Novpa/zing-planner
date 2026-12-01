import type { Company } from "@prisma/client";
import { FEATURE_KEYS, type CompanyDTO, type Feature } from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { companyLogoPath, MIME_BY_EXT } from "../lib/note-files";
import { prisma } from "../lib/prisma";
import { asSystem } from "../lib/tenant";
import { getStorage } from "../lib/storage";

/**
 * Companies as the rest of the API sees them: status and features are checked on every request,
 * so they're cached briefly (and dropped right away when the platform console changes them).
 */

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; company: Company | null }>();

export async function getCompany(id: string): Promise<Company | null> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.company;
  const company = await prisma.company.findUnique({ where: { id } });
  cache.set(id, { at: Date.now(), company });
  return company;
}

export const forgetCompany = (id: string) => cache.delete(id);

export const paused = () => new HttpError(403, "Your company's access to Zing Planner is paused. Contact the person who set it up.", "company_suspended");

/** The company of a signed-in request: must exist and be active. */
export async function activeCompany(id: string): Promise<Company> {
  const company = await getCompany(id);
  if (!company) throw new HttpError(401, "Not signed in", "unauthenticated");
  if (company.status !== "ACTIVE") throw paused();
  return company;
}

/** Some features also need the server set up for them: files need storage (R2). */
const serverSupports = (feature: Feature) => feature !== "files" || !!getStorage();
export const enabledFeatures = (company: Pick<Company, "features">): Feature[] => FEATURE_KEYS.filter((f) => company.features.includes(f) && serverSupports(f));
export const hasFeature = (company: Pick<Company, "features">, feature: Feature) => company.features.includes(feature) && serverSupports(feature);

export const companyLogoUrl = (company: Pick<Company, "id" | "logoKey">) => (company.logoKey ? `/api/v1/company/${company.id}/logo/${company.logoKey}` : null);

export function toCompanyDTO(company: Company): CompanyDTO {
  return { id: company.id, name: company.name, color: company.color, logoUrl: companyLogoUrl(company), features: enabledFeatures(company) };
}

/** Logos aren't secret: any signed-in person may load one (the platform console shows every company's). */
export async function logoFile(companyId: string, file: string) {
  const company = await getCompany(companyId);
  if (!company || company.logoKey !== file) throw notFound("Logo");
  return { path: companyLogoPath(companyId, file), mime: MIME_BY_EXT[file.split(".").pop()!] };
}

/** Active people plus pending invites must fit the company's seats (no limit when unset). */
export async function assertSeatAvailable(company: Pick<Company, "id" | "maxSeats">) {
  if (company.maxSeats === null) return;
  const used = await asSystem(() => prisma.user.count({ where: { companyId: company.id, active: true } }));
  if (used >= company.maxSeats) throw new HttpError(409, `Your company has used all ${company.maxSeats} seats. Ask the person who set up Zing Planner for more.`, "seat_limit");
}

export async function isSuperAdmin(userId: string) {
  const user = await asSystem(() => prisma.user.findUnique({ where: { id: userId }, select: { isSuperAdmin: true, active: true } }));
  return !!(user?.active && user.isSuperAdmin);
}
