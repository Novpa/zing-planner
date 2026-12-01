import { createServer } from "node:http";
import { createApp } from "./app";
import { env } from "./lib/env";
import { closeQueues } from "./lib/queue";
import { closeRealtime, initRealtime } from "./lib/realtime";
import { flushNotes } from "./lib/notes-collab";
import { prisma } from "./lib/prisma";
import { startBackgroundJobs } from "./jobs";

const server = createServer(createApp());
initRealtime(server);
server.listen(env.port, () => {
  console.log(`Zing Planner API listening on http://localhost:${env.port}`);
});

const stopJobs = env.runWorkers ? await startBackgroundJobs() : async () => {};

async function shutdown(signal: string) {
  console.log(`[api] ${signal} received, shutting down`);
  await flushNotes(); // unsaved live edits
  await closeRealtime();
  server.close();
  await stopJobs();
  await closeQueues();
  await prisma.$disconnect();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
