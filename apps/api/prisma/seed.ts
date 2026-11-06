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

  console.log(`Seeded ${users.length} users (password: ${PASSWORD})`);
}

main().finally(() => prisma.$disconnect());
