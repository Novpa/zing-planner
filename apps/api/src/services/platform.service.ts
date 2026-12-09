import type { Company } from "@prisma/client";
import {
  FEATURE_KEYS,
  POSITION_STEP,
  type CreateCompanyInput,
  type InviteCompanyAdminInput,
  type PlatformAdminDTO,
  type PlatformCompanyDTO,
  type UpdateCompanyInput,
} from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { env } from "../lib/env";
import { saveCompanyLogo } from "../lib/note-files";
import { prisma } from "../lib/prisma";
import { disconnectCompany, emitToCompany } from "../lib/realtime";
import { asCompany, asSystem } from "../lib/tenant";
import { usageHistory } from "./ai-usage.service";
import { randomToken, sha256 } from "../lib/tokens";
import { inviteEmail, passwordResetEmail } from "../emails/templates";
import { forgetCompany, toCompanyDTO } from "./companies.service";
import { sendEmail } from "./email.service";
import { assertNoLiveLink, durationText, INVITE_TTL_MS, inviteLimiter, inviteToCompany, RESET_TTL_MS } from "./users.service";

/**
 * The platform console: companies, their features, seats and admins. Deliberately nothing here reads
 * a company's own content (spaces, tasks, chats, notes): running the platform doesn't mean seeing inside.
 */

const LOGO_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const LOGO_MAX_BYTES = 1024 * 1024;

/** Per company: people who've joined, and invites still open (no password yet). */
async function headcount(companyIds: string[]) {
  const count = (pending: boolean) =>
    prisma.user.groupBy({ by: ["companyId"], where: { companyId: { in: companyIds }, active: true, passwordHash: pending ? null : { not: null } }, _count: { _all: true } });
  const [joined, pending] = await Promise.all([count(false), count(true)]);
  const counts = new Map(companyIds.map((id) => [id, { activeUsers: 0, pendingInvites: 0 }]));
  for (const r of joined) counts.get(r.companyId)!.activeUsers = r._count._all;
  for (const r of pending) counts.get(r.companyId)!.pendingInvites = r._count._all;
  return counts;
}

function toPlatformCompanyDTO(company: Company, counts?: { activeUsers: number; pendingInvites: number }): PlatformCompanyDTO {
  return {
    ...toCompanyDTO(company),
    slug: company.slug,
    timezone: company.timezone,
    maxSeats: company.maxSeats,
    aiBudgetUsd: company.aiBudgetUsd,
    status: company.status,
    createdAt: company.createdAt.toISOString(),
    activeUsers: counts?.activeUsers ?? 0,
    pendingInvites: counts?.pendingInvites ?? 0,
  };
}

async function findCompany(id: string) {
  const company = await prisma.company.findUnique({ where: { id } });
  if (!company) throw notFound("Company");
  return company;
}

async function withCounts(company: Company) {
  return toPlatformCompanyDTO(company, (await asSystem(() => headcount([company.id]))).get(company.id));
}

export async function listCompanies(): Promise<PlatformCompanyDTO[]> {
  const companies = await prisma.company.findMany({ orderBy: { createdAt: "asc" } });
  const counts = await asSystem(() => headcount(companies.map((c) => c.id)));
  return companies.map((c) => toPlatformCompanyDTO(c, counts.get(c.id)));
}

export async function getCompany(id: string) {
  const company = await findCompany(id);
  const admins = await asSystem(() =>
    prisma.user.findMany({
      where: { companyId: id, role: "ADMIN" },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, email: true, passwordHash: true, active: true },
    }),
  );
  return {
    company: await withCounts(company),
    aiUsage: await usageHistory(id),
    admins: admins.map((a): PlatformAdminDTO => ({ id: a.id, name: a.name, email: a.email, pending: a.passwordHash === null, active: a.active })),
  };
}

export async function createCompany({ features, ...input }: CreateCompanyInput) {
  if (await prisma.company.findUnique({ where: { slug: input.slug } })) throw new HttpError(409, "That short name is taken", "slug_taken");
  const company = await prisma.company.create({ data: { ...input, features: features ?? [...FEATURE_KEYS] } });
  // A first space, so the new company doesn't start on an empty sidebar.
  await asCompany(company.id, () => prisma.space.create({ data: { name: "General", emoji: "🏠", position: POSITION_STEP } }));
  return withCounts(company);
}

export async function updateCompany(actorCompanyId: string, id: string, input: UpdateCompanyInput) {
  const before = await findCompany(id);
  if (input.status === "SUSPENDED" && id === actorCompanyId) throw new HttpError(400, "You can't pause your own company", "own_company");
  const company = await prisma.company.update({ where: { id }, data: input });
  forgetCompany(id);
  emitToCompany(id, "company:changed");
  if (before.status === "ACTIVE" && company.status === "SUSPENDED") await signOutCompany(id);
  return withCounts(company);
}

/** Paused: everyone's signed out now and their live connections close (new sign-ins are refused). */
async function signOutCompany(companyId: string) {
  await prisma.refreshToken.updateMany({ where: { user: { companyId }, revokedAt: null }, data: { revokedAt: new Date() } });
  disconnectCompany(companyId);
}

export async function setLogo(id: string, mime: string | undefined, data: Buffer) {
  await findCompany(id);
  if (!mime || !LOGO_TYPES.includes(mime)) throw new HttpError(415, "Images only (PNG, JPEG, GIF or WebP)", "unsupported_type");
  if (!data.length || data.length > LOGO_MAX_BYTES) throw new HttpError(413, "Logos can be up to 1 MB", "too_large");
  const logoKey = await saveCompanyLogo(id, mime, data);
  const company = await prisma.company.update({ where: { id }, data: { logoKey } });
  forgetCompany(id);
  emitToCompany(id, "company:changed");
  return withCounts(company);
}

export async function removeLogo(id: string) {
  await findCompany(id);
  const company = await prisma.company.update({ where: { id }, data: { logoKey: null } });
  forgetCompany(id);
  emitToCompany(id, "company:changed");
  return withCounts(company);
}

export async function inviteAdmin(actorId: string, id: string, input: InviteCompanyAdminInput) {
  inviteLimiter.check(actorId);
  await findCompany(id);
  const actor = await asSystem(() => prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }));
  const { user, inviteUrl } = await inviteToCompany(id, actor?.name ?? "Zing Planner", { ...input, role: "ADMIN" });
  return { admin: { id: user.id, name: user.name, email: user.email, pending: true, active: true } satisfies PlatformAdminDTO, inviteUrl };
}

/** A fresh invite link for an admin who hasn't set their password yet, once the last one has expired. */
export async function resendAdminInvite(actorId: string, id: string, userId: string) {
  const company = await findCompany(id);
  const admin = await asSystem(() => prisma.user.findFirst({ where: { id: userId, companyId: id, role: "ADMIN" } }));
  if (!admin) throw notFound("Admin");
  if (admin.passwordHash) throw new HttpError(409, "They've already set up their account", "already_joined");
  assertNoLiveLink(admin);
  const token = randomToken();
  await asSystem(() => prisma.user.update({ where: { id: admin.id }, data: { inviteToken: sha256(token), inviteExpiry: new Date(Date.now() + INVITE_TTL_MS), active: true } }));
  const actor = await asSystem(() => prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }));
  const inviteUrl = `${env.webOrigin}/invite/${token}`;
  await sendEmail(admin.email, inviteEmail({ name: admin.name, inviteUrl, invitedBy: actor?.name ?? "Zing Planner", company: company.name, validFor: durationText(INVITE_TTL_MS) }));
  return { inviteUrl };
}

/**
 * Emails someone (in any company) a link to choose a new password. Only the platform owner can do this;
 * their current password and sessions keep working until the new password is set. One live link at a time.
 */
export async function sendPasswordReset(actorId: string, email: string) {
  const user = await asSystem(() => prisma.user.findUnique({ where: { email: email.toLowerCase() } }));
  if (!user) throw new HttpError(404, "No Zing Planner account uses this email", "not_found");
  if (!user.active) throw new HttpError(409, "This account is deactivated. Their company admin can reactivate it first.", "inactive");
  const company = await findCompany(user.companyId);
  if (company.status !== "ACTIVE") throw new HttpError(409, `${company.name} is paused: resume it first`, "company_suspended");
  assertNoLiveLink(user);
  const token = randomToken();
  // Never set up yet: this is just a fresh invite, valid as long as one.
  const ttl = user.passwordHash ? RESET_TTL_MS : INVITE_TTL_MS;
  await asSystem(() => prisma.user.update({ where: { id: user.id }, data: { inviteToken: sha256(token), inviteExpiry: new Date(Date.now() + ttl) } }));
  const actor = await asSystem(() => prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }));
  if (!user.passwordHash) {
    const inviteUrl = `${env.webOrigin}/invite/${token}`;
    await sendEmail(user.email, inviteEmail({ name: user.name, inviteUrl, invitedBy: actor?.name ?? "Zing Planner", company: company.name, validFor: durationText(INVITE_TTL_MS) }));
    return { url: inviteUrl, name: user.name, company: company.name };
  }
  const resetUrl = `${env.webOrigin}/invite/${token}?reset=1`;
  await sendEmail(user.email, passwordResetEmail({ name: user.name, resetUrl, sentBy: actor?.name ?? "Zing Planner", validFor: durationText(RESET_TTL_MS) }));
  return { url: resetUrl, name: user.name, company: company.name };
}
