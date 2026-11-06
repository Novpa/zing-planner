import bcrypt from "bcryptjs";
import { PrismaClient, type Role } from "@prisma/client";

const prisma = new PrismaClient();
const PASSWORD = "password123";

const people: { email: string; name: string; role: Role; avatarColor: string }[] = [
  { email: "admin@orbit.local", name: "Alex Admin", role: "ADMIN", avatarColor: "#6366f1" },
  { email: "manager@orbit.local", name: "Morgan Manager", role: "MANAGER", avatarColor: "#0ea5e9" },
  { email: "member@orbit.local", name: "Sam Member", role: "MEMBER", avatarColor: "#10b981" },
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

  for (const [id, name, color] of [
    ["seed-website", "Website Redesign", "#ec4899"],
    ["seed-ops", "Internal Ops", "#f59e0b"],
  ] as const) {
    await prisma.project.upsert({ where: { id }, update: {}, create: { id, name, color, teamId: team.id } });
  }

  if ((await prisma.task.count()) === 0) await seedTasks(users.map((u) => u.id));
  if ((await prisma.event.count()) === 0) await seedEvents(users[2].id);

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

main().finally(() => prisma.$disconnect());
