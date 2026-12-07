/**
 * Makes someone the platform owner (super admin): they get the Companies console, where they create
 * companies, switch features on or off and invite each company's first admin. It never shows a
 * company's spaces, tasks, chats or notes. There's deliberately no way to do this from the app.
 *   npm run make-super-admin -w @orbit/api -- you@company.com
 *   npm run make-super-admin -w @orbit/api -- you@company.com --remove
 * In production: railway ssh -s "@orbit/api" -- npm run make-super-admin -w @orbit/api -- you@company.com
 */
import { prisma } from "../src/lib/prisma";
import { asSystem } from "../src/lib/tenant";

const args = process.argv.slice(2);
const remove = args.includes("--remove");
const email = args.find((a) => a !== "--remove")?.toLowerCase();

if (!email?.includes("@")) {
  console.error("Usage: npm run make-super-admin -w @orbit/api -- you@company.com [--remove]");
  process.exit(1);
}

const user = await asSystem(() => prisma.user.findUnique({ where: { email } }));
if (!user) {
  console.error(`No account for ${email}. Create it first (npm run create-admin).`);
  process.exit(1);
}
await asSystem(() => prisma.user.update({ where: { id: user.id }, data: { isSuperAdmin: !remove } }));
console.log(remove ? `${email} is no longer a super admin.` : `${email} is now a super admin. Reload Zing Planner to see the Companies console.`);
await prisma.$disconnect();
