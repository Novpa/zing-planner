/**
 * Creates the first admin on a fresh (production) database and prints a one-time link to set a password.
 *   npm run create-admin -w @orbit/api -- you@company.com "Your Name"
 * Run it where the API's environment is available (e.g. `railway run …`), or locally with .env.
 */
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { randomToken, sha256 } from "../src/lib/tokens";

const [email, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(" ").trim();
if (!email?.includes("@") || !name) {
  console.error('Usage: npm run create-admin -w @orbit/api -- you@company.com "Your Name"');
  process.exit(1);
}

const token = randomToken();
const normalized = email.toLowerCase();
const existing = await prisma.user.findUnique({ where: { email: normalized } });
if (existing?.passwordHash) {
  console.error(`${normalized} already exists and has a password. Sign in, or reset it from the Team page.`);
  process.exit(1);
}
const data = { name, role: "ADMIN" as const, inviteToken: sha256(token), inviteExpiry: new Date(Date.now() + 7 * 24 * 3600_000) };
await (existing ? prisma.user.update({ where: { id: existing.id }, data }) : prisma.user.create({ data: { email: normalized, ...data } }));
console.log(`Admin ${normalized} is ready. Open this link within 7 days to set your password:\n\n  ${env.webOrigin}/invite/${token}\n`);
await prisma.$disconnect();
