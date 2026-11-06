/** Standalone worker process (run with DISABLE_WORKERS=1 on the API instances). */
import { closeQueues } from "./lib/queue";
import { prisma } from "./lib/prisma";
import { startBackgroundJobs } from "./jobs";

const stop = await startBackgroundJobs();
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await stop();
    await closeQueues();
    await prisma.$disconnect();
    process.exit(0);
  });
}
