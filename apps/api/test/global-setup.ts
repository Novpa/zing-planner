import { execSync } from "node:child_process";

export default function setup() {
  // Apply the real migrations (includes raw-SQL indexes) to the test DB; tests clean their own tables.
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: "postgresql://orbit:orbit@localhost:5440/orbit_test" },
  });
}
