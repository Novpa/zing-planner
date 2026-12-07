import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { FEATURE_KEYS } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { asCompany } from "../src/lib/tenant";

/** Local demo data goes in the first company (created by the companies migration). */
const COMPANY = { id: "gaynav", name: "gaynav", slug: "gaynav" };
const PASSWORD = "password123";

const people: { email: string; name: string; role: Role; avatarColor: string }[] = [
  { email: "admin@zingplanner.local", name: "Alex Admin", role: "ADMIN", avatarColor: "#6366f1" },
  { email: "manager@zingplanner.local", name: "Morgan Manager", role: "MANAGER", avatarColor: "#0ea5e9" },
  { email: "member@zingplanner.local", name: "Sam Member", role: "MEMBER", avatarColor: "#10b981" },
];

async function main() {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const users = await Promise.all(
    people.map((p) => prisma.user.upsert({ where: { email: p.email }, update: {}, create: { ...p, passwordHash } })),
  );

  const team = await prisma.team.upsert({
    where: { id: "seed-team" },
    update: {},
    create: { id: "seed-team", name: "Product", members: { create: users.map((u) => ({ userId: u.id })) } },
  });

  const space = await prisma.space.upsert({
    where: { id: "seed-space" },
    update: {},
    create: { id: "seed-space", name: "Product", emoji: "🚀", color: "#6366f1", position: 1024 },
  });
  for (const [i, [id, name, color]] of (
    [
      ["seed-website", "Website Redesign", "#ec4899"],
      ["seed-ops", "Internal Ops", "#f59e0b"],
    ] as const
  ).entries()) {
    await prisma.project.upsert({
      where: { id },
      update: {},
      create: { id, name, color, teamId: team.id, spaceId: space.id, position: (i + 1) * 1024 },
    });
  }

  if ((await prisma.task.count()) === 0) await seedTasks(users.map((u) => u.id));
  if ((await prisma.event.count()) === 0) await seedEvents(users[2].id);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if ((await prisma.timeEntry.count({ where: { startedAt: { lt: today } } })) === 0) await seedHistory([users[1].id, users[2].id], today);

  console.log(`Seeded ${users.length} users (password: ${PASSWORD})`);
}

async function seedTasks([adminId, managerId, memberId]: string[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = (offset: number, hour?: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    if (hour !== undefined) d.setHours(hour);
    return d;
  };

  const tasks = [
    { title: "Finalize homepage wireframes", projectId: "seed-website", assigneeId: memberId, dueAt: day(0, 15), dueHasTime: true, priority: "HIGH", estimateMin: 120, status: "IN_PROGRESS" },
    { title: "Write copy for pricing page", projectId: "seed-website", assigneeId: memberId, dueAt: day(2), priority: "MEDIUM", estimateMin: 90 },
    { title: "Review brand color palette", projectId: "seed-website", assigneeId: managerId, dueAt: day(-1), priority: "URGENT" },
    { title: "Renew office internet contract", projectId: "seed-ops", assigneeId: adminId, dueAt: day(5), priority: "LOW" },
    { title: "Plan Q1 team offsite", projectId: "seed-ops", assigneeId: managerId, dueAt: day(10), estimateMin: 240 },
    { title: "Update onboarding checklist", projectId: "seed-ops", assigneeId: memberId, status: "DONE", completedAt: day(-1, 11) },
    { title: "Read design system docs", assigneeId: memberId },
  ] as const;

  for (const [i, t] of tasks.entries()) {
    const task = await prisma.task.create({ data: { ...t, creatorId: managerId, position: (i + 1) * 1024 } });
    if (t.title === "Finalize homepage wireframes") {
      for (const [j, [title, status]] of ([["Hero section", "DONE"], ["Feature grid", "TODO"], ["Footer", "TODO"]] as const).entries()) {
        await prisma.task.create({
          data: { title, status, parentId: task.id, projectId: t.projectId, assigneeId: memberId, creatorId: managerId, position: (j + 1) * 1024 },
        });
      }
    }
  }
}

async function seedEvents(memberId: string) {
  const at = (hour: number, minute = 0) => {
    const d = new Date();
    d.setHours(hour, minute, 0, 0);
    return d;
  };
  const wireframes = await prisma.task.findFirst({ where: { title: "Finalize homepage wireframes" } });
  await prisma.event.createMany({
    data: [
      { title: "Team standup", startAt: at(9, 30), endAt: at(9, 45), ownerId: memberId },
      { title: "Finalize homepage wireframes", startAt: at(10), endAt: at(12), ownerId: memberId, taskId: wireframes?.id },
      { title: "Lunch", startAt: at(12, 30), endAt: at(13, 30), ownerId: memberId },
      { title: "Design review", startAt: at(15), endAt: at(16), ownerId: memberId },
    ],
  });
}

/** ~2 weeks of tracked time and finished tasks so Reports has something to show. */
async function seedHistory(userIds: string[], today: Date) {
  const tasks = await prisma.task.findMany({ where: { parentId: null }, orderBy: { position: "asc" } });
  if (!tasks.length) return;
  let seed = 7;
  const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280); // deterministic

  for (const [u, userId] of userIds.entries()) {
    for (let back = 14; back >= 1; back--) {
      const day = new Date(today);
      day.setDate(day.getDate() - back);
      if (day.getDay() === 0 || day.getDay() === 6) continue;
      let minute = 9 * 60 + Math.floor(rand() * 30);
      const blocks = 2 + Math.floor(rand() * 3);
      for (let b = 0; b < blocks; b++) {
        const length = 30 + Math.floor(rand() * 7) * 15;
        const start = new Date(day.getTime() + minute * 60_000);
        const task = tasks[(b + back + u) % tasks.length];
        await prisma.timeEntry.create({
          data: { userId, taskId: rand() < 0.85 ? task.id : null, startedAt: start, endedAt: new Date(start.getTime() + length * 60_000), note: "Demo data" },
        });
        minute += length + 15 + Math.floor(rand() * 45);
      }
    }
  }

  // A few finished tasks with estimates, completed over the past two weeks.
  const finished = [
    ["Audit accessibility on landing page", 120, 3],
    ["Set up analytics events", 90, 5],
    ["Draft hiring scorecard", 60, 8],
    ["Migrate docs to new wiki", 180, 10],
  ] as const;
  for (const [i, [title, estimateMin, daysAgo]] of finished.entries()) {
    const userId = userIds[i % userIds.length];
    const completedAt = new Date(today.getTime() - daysAgo * 86_400_000 + 16 * 3_600_000);
    const task = await prisma.task.create({
      data: { title, estimateMin, status: "DONE", completedAt, creatorId: userId, assigneeId: userId, projectId: i % 2 ? "seed-ops" : "seed-website", position: 9000 + i },
    });
    const tracked = Math.round(estimateMin * [1.4, 0.8, 1.05, 1.6][i]);
    const start = new Date(completedAt.getTime() - tracked * 60_000);
    await prisma.timeEntry.create({ data: { userId, taskId: task.id, startedAt: start, endedAt: completedAt, note: "Demo data" } });
  }
}

await prisma.company.upsert({ where: { id: COMPANY.id }, update: {}, create: { ...COMPANY, features: [...FEATURE_KEYS] } });
await asCompany(COMPANY.id, main).finally(() => prisma.$disconnect());
