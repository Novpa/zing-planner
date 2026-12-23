import { Worker } from "bullmq";
import { deliverMail, type MailMessage } from "../lib/mailer";
import { getQueue, QUEUES, redisConnection } from "../lib/queue";
import { asSystem } from "../lib/tenant";
import { dispatchDue } from "../services/reminders.service";
import { sendDueDigests } from "../services/digest.service";
import { sweepCalls } from "../services/calls.service";
import { queueDriveAll, queueSyncAll, runGoogleJob, type GoogleJob } from "../services/google-calendar.service";
import { sweepRemovedFiles } from "../services/table-files.service";
import { topUpAll as topUpSeries } from "../services/event-series.service";
import { startDue as startDonorResearch } from "../services/donor-research.service";

const REMINDER_EVERY_MS = 30_000;
const DIGEST_EVERY_MS = 5 * 60_000;
/** Without Google push notifications (no public URL), this is how fast Google changes show up. */
const GOOGLE_SYNC_EVERY_MS = 2 * 60_000;
const CALL_SWEEP_EVERY_MS = 30_000;
/** Full check of everyone's notes copy in Google Drive (edits are pushed within a minute anyway). */
const DRIVE_NOTES_EVERY_MS = 60 * 60_000;
/** Files taken out of every table cell: noted, then deleted from storage 30 days later. */
const FILE_SWEEP_EVERY_MS = 6 * 60 * 60_000;
/** Repeating calendar blocks are made about six months ahead; this keeps them ahead. */
const SERIES_TOP_UP_EVERY_MS = 24 * 60 * 60_000;
/** Weekly donor research: each hour, companies whose day and hour has come. */
const DONOR_RESEARCH_EVERY_MS = 60 * 60_000;

// They work across every company; each one then handles its items inside their own company (lib/tenant.ts).
const scheduled: Record<string, () => Promise<unknown>> = {
  "dispatch-reminders": () => asSystem(() => dispatchDue()),
  "daily-digests": () => asSystem(() => sendDueDigests()),
  "google-sync": () => asSystem(() => queueSyncAll()),
  "sweep-calls": () => asSystem(() => sweepCalls()),
  "drive-notes": () => asSystem(() => queueDriveAll()),
  "sweep-files": () => asSystem(() => sweepRemovedFiles()),
  "top-up-series": () => topUpSeries(),
  "donor-research": async () => startDonorResearch(),
};

/**
 * Starts recurring jobs and the email worker. With Redis this uses BullMQ (safe across many
 * API instances: each tick runs once); without Redis it falls back to simple in-process timers.
 * Returns a function that stops everything.
 */
export async function startBackgroundJobs(): Promise<() => Promise<void>> {
  const connection = redisConnection();

  if (!connection) {
    console.warn("[jobs] REDIS_URL not set: running reminders/digests on in-process timers");
    const timers = [
      setInterval(() => scheduled["dispatch-reminders"]().catch(console.error), REMINDER_EVERY_MS),
      setInterval(() => scheduled["daily-digests"]().catch(console.error), DIGEST_EVERY_MS),
      setInterval(() => scheduled["google-sync"]().catch(console.error), GOOGLE_SYNC_EVERY_MS),
      setInterval(() => scheduled["sweep-calls"]().catch(console.error), CALL_SWEEP_EVERY_MS),
      setInterval(() => scheduled["drive-notes"]().catch(console.error), DRIVE_NOTES_EVERY_MS),
      setInterval(() => scheduled["sweep-files"]().catch(console.error), FILE_SWEEP_EVERY_MS),
      setInterval(() => scheduled["top-up-series"]().catch(console.error), SERIES_TOP_UP_EVERY_MS),
      setInterval(() => scheduled["donor-research"]().catch(console.error), DONOR_RESEARCH_EVERY_MS),
    ];
    return async () => timers.forEach(clearInterval);
  }

  const scheduler = getQueue(QUEUES.scheduler)!;
  await scheduler.upsertJobScheduler("dispatch-reminders", { every: REMINDER_EVERY_MS }, { name: "dispatch-reminders" });
  await scheduler.upsertJobScheduler("daily-digests", { every: DIGEST_EVERY_MS }, { name: "daily-digests" });
  await scheduler.upsertJobScheduler("google-sync", { every: GOOGLE_SYNC_EVERY_MS }, { name: "google-sync" });
  await scheduler.upsertJobScheduler("sweep-calls", { every: CALL_SWEEP_EVERY_MS }, { name: "sweep-calls" });
  await scheduler.upsertJobScheduler("drive-notes", { every: DRIVE_NOTES_EVERY_MS }, { name: "drive-notes" });
  await scheduler.upsertJobScheduler("sweep-files", { every: FILE_SWEEP_EVERY_MS }, { name: "sweep-files" });
  await scheduler.upsertJobScheduler("top-up-series", { every: SERIES_TOP_UP_EVERY_MS }, { name: "top-up-series" });
  await scheduler.upsertJobScheduler("donor-research", { every: DONOR_RESEARCH_EVERY_MS }, { name: "donor-research" });

  const workers = [
    new Worker(
      QUEUES.scheduler,
      async (job) => {
        const run = scheduled[job.name];
        if (!run) throw new Error(`Unknown scheduled job ${job.name}`);
        return run();
      },
      { connection },
    ),
    new Worker<MailMessage>(QUEUES.email, (job) => deliverMail(job.data), { connection, concurrency: 5 }),
    new Worker<GoogleJob>(QUEUES.google, (job) => runGoogleJob(job.data), { connection, concurrency: 4 }),
  ];
  for (const w of workers) {
    w.on("failed", (job, err) => console.error(`[jobs] ${w.name}/${job?.name} failed (attempt ${job?.attemptsMade}):`, err.message));
  }
  console.log("[jobs] background workers started");
  return async () => {
    await Promise.all(workers.map((w) => w.close()));
  };
}
