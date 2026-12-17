import request from "supertest";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { testOutbox } from "../src/lib/mailer";
import { testEmits } from "../src/lib/realtime";
import { testPushes } from "../src/lib/push";
import { asCompany, asSystem, setFallbackTenant } from "../src/lib/tenant";
import { forgetCompany } from "../src/services/companies.service";
import { inviteLimiter } from "../src/services/users.service";
import { FEATURE_KEYS } from "@orbit/shared";

// Safety net: these tests wipe every table. Without the vitest config's DATABASE_URL, Prisma would
// silently fall back to apps/api/.env and empty the development database instead.
const dbUrl = process.env.DATABASE_URL ?? "";
if (!/\/orbit_test(\?|$)/.test(dbUrl)) {
  throw new Error(`Refusing to run tests against "${dbUrl || "(DATABASE_URL unset)"}": the database name must be orbit_test.`);
}

export const app = createApp();

/** The company tests work in unless they say otherwise (test code outside requests runs inside it). */
export const TEST_COMPANY = "testco";
setFallbackTenant({ companyId: TEST_COMPANY });

export async function resetDb() {
  testOutbox.length = 0;
  testEmits.length = 0;
  testPushes.length = 0;
  inviteLimiter.reset();
  await asSystem(wipe);
  forgetCompany(TEST_COMPANY);
  await prisma.company.create({ data: { id: TEST_COMPANY, name: "Test Co", slug: TEST_COMPANY, features: [...FEATURE_KEYS] } });
}

/** A second company, for checking that companies never see each other. */
export async function createCompany(slug: string, data: Partial<{ features: string[]; maxSeats: number | null }> = {}) {
  return prisma.company.create({ data: { id: slug, name: slug, slug, features: [...FEATURE_KEYS], ...data } });
}

async function wipe() {
  await prisma.pushSubscription.deleteMany();
  await prisma.planner.deleteMany();
  await prisma.spaceEvent.deleteMany();
  await prisma.callRecording.deleteMany();
  await prisma.call.deleteMany();
  await prisma.calendarAccount.deleteMany();
  await prisma.message.deleteMany();
  await prisma.channelMember.deleteMany();
  await prisma.channel.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.reminder.deleteMany();
  await prisma.timeEntry.deleteMany();
  await prisma.event.deleteMany();
  await prisma.eventSeries.deleteMany();
  await prisma.task.deleteMany({ where: { parentId: { not: null } } });
  await prisma.task.deleteMany();
  await prisma.project.deleteMany();
  await prisma.note.deleteMany();
  await prisma.folder.deleteMany();
  await prisma.spaceMember.deleteMany();
  await prisma.space.deleteMany();
  await prisma.team.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
  await prisma.company.deleteMany();
}

const passwordHash = bcrypt.hashSync("password123", 4);

export function createUser(email: string, role: Role = "MEMBER", companyId = TEST_COMPANY) {
  return asCompany(companyId, () => prisma.user.create({ data: { email, name: email.split("@")[0], role, passwordHash } }));
}

/** Creates a user and returns a supertest agent already signed in as them. */
export async function signedIn(email: string, role: Role = "MEMBER", companyId = TEST_COMPANY) {
  const user = await createUser(email, role, companyId);
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({ email, password: "password123" }).expect(200);
  const accessCookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("orbit_at="))!.split(";")[0];
  return { user, agent, accessCookie };
}

/** A public space for fixtures that need a list (projects must live in a space). */
export async function spaceId() {
  const existing = await prisma.space.findFirst({ where: { name: "General" } });
  return (existing ?? (await prisma.space.create({ data: { name: "General", emoji: "🏠", position: 1024 } }))).id;
}
