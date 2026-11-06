import { createApp } from "./app";
import { env } from "./lib/env";
import { closeQueues } from "./lib/queue";
import { prisma } from "./lib/prisma";
import { startBackgroundJobs } from "./jobs";

const server = createApp().listen(env.port, () => {
  console.log(`Orbit API listening on http://localhost:${env.port}`);
});

const stopJobs = env.runWorkers ? await startBackgroundJobs() : async () => {};

async function shutdown(signal: string) {
  console.log(`[api] ${signal} received, shutting down`);
  server.close();
  await stopJobs();
  await closeQueues();
  await prisma.$disconnect();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
