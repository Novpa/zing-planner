import request from "supertest";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { testOutbox } from "../src/lib/mailer";
import { testEmits } from "../src/lib/realtime";

export const app = createApp();

export async function resetDb() {
  testOutbox.length = 0;
  testEmits.length = 0;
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
  await prisma.task.deleteMany({ where: { parentId: { not: null } } });
  await prisma.task.deleteMany();
  await prisma.project.deleteMany();
  await prisma.team.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
}

const passwordHash = bcrypt.hashSync("password123", 4);

export function createUser(email: string, role: Role = "MEMBER") {
  return prisma.user.create({ data: { email, name: email.split("@")[0], role, passwordHash } });
}

/** Creates a user and returns a supertest agent already signed in as them. */
export async function signedIn(email: string, role: Role = "MEMBER") {
  const user = await createUser(email, role);
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/login").send({ email, password: "password123" }).expect(200);
  const accessCookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("orbit_at="))!.split(";")[0];
  return { user, agent, accessCookie };
}
