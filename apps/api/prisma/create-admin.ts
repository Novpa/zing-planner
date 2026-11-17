/**
 * Creates the first admin on a fresh (production) database and prints a one-time link to set a password.
 *   npm run create-admin -w @orbit/api -- you@company.com "Your Name"
 * Forgot a password? Print a new set-password link for any existing account (signs it out everywhere):
 *   npm run create-admin -w @orbit/api -- you@company.com --reset
 * In production, run it on the server: railway ssh -s "@orbit/api" -- npm run create-admin -w @orbit/api -- …
 * New admins join the first company (gaynav); other companies get theirs from the platform console.
 */
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { randomToken, sha256 } from "../src/lib/tokens";
import { asCompany, asSystem } from "../src/lib/tenant";

const FIRST_COMPANY = "gaynav";

const LINK_TTL_MS = 7 * 24 * 3600_000;
const args = process.argv.slice(2);
const reset = args.includes("--reset");
const [email, ...nameParts] = args.filter((a) => a !== "--reset");
const name = nameParts.join(" ").trim();

if (!email?.includes("@") || (!reset && !name)) {
  console.error('Usage: npm run create-admin -w @orbit/api -- you@company.com "Your Name"');
  console.error("       npm run create-admin -w @orbit/api -- you@company.com --reset");
  process.exit(1);
}

const normalized = email.toLowerCase();
const token = randomToken();
const link = { inviteToken: sha256(token), inviteExpiry: new Date(Date.now() + LINK_TTL_MS) };
const existing = await asSystem(() => prisma.user.findUnique({ where: { email: normalized } }));

if (reset) {
  if (!existing) {
    console.error(`No account for ${normalized}. Create it without --reset.`);
    process.exit(1);
  }
  await asSystem(() =>
    prisma.$transaction([
      prisma.user.update({ where: { id: existing.id }, data: { ...link, active: true } }),
      prisma.refreshToken.deleteMany({ where: { userId: existing.id } }), // sign out everywhere
    ]),
  );
  console.log(`Password reset for ${normalized} (${existing.role}). Open this link within 7 days to set a new password:`);
} else {
  if (existing?.passwordHash) {
    console.error(`${normalized} already exists and has a password. Sign in, or get a new password link with --reset.`);
    process.exit(1);
  }
  const data = { name, role: "ADMIN" as const, ...link };
  await asCompany(existing?.companyId ?? FIRST_COMPANY, () =>
    existing ? prisma.user.update({ where: { id: existing.id }, data }) : prisma.user.create({ data: { email: normalized, ...data } }),
  );
  console.log(`Admin ${normalized} is ready. Open this link within 7 days to set your password:`);
}
console.log(`\n  ${env.webOrigin}/invite/${token}\n`);
await prisma.$disconnect();
