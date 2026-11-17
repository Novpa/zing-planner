import type { Event, ReminderKind, Task } from "@prisma/client";
import { formatDistanceStrict } from "date-fns";
import { prisma } from "../lib/prisma";
import { asCompany } from "../lib/tenant";
import { getCompany } from "./companies.service";
import { reminderEmail } from "../emails/templates";
import { notify } from "./notifications.service";

/** Skip reminders whose moment has long passed (e.g. the worker was down). */
const STALE_AFTER_MS = 5 * 60_000;
const BATCH_SIZE = 200;

async function upsertReminder(userId: string, kind: ReminderKind, targetId: string, at: Date, leadMin: number) {
  const remindAt = new Date(at.getTime() - leadMin * 60_000);
  if (leadMin <= 0 || remindAt <= new Date()) {
    await prisma.reminder.deleteMany({ where: { userId, kind, targetId } });
    return;
  }
  await prisma.reminder.upsert({
    where: { userId_kind_targetId: { userId, kind, targetId } },
    create: { userId, kind, targetId, remindAt },
    update: { remindAt, sentAt: null }, // re-arm if the time moved
  });
}

/** Keep the "starts in N min" reminder in step with an event. Call after every create/update. */
export async function syncEventReminder(event: Pick<Event, "id" | "ownerId" | "startAt" | "allDay" | "source">) {
  const owner = await prisma.user.findUnique({ where: { id: event.ownerId }, select: { reminderLeadMin: true } });
  // Google already reminds people about their Google meetings; don't double up.
  if (!owner || event.allDay || event.source === "google") {
    await clearReminders("EVENT_START", event.id);
    return;
  }
  await upsertReminder(event.ownerId, "EVENT_START", event.id, event.startAt, owner.reminderLeadMin);
}

/** Keep the "due in N min" reminder in step with a task (timed due dates only; date-only goes in the digest). */
export async function syncTaskReminder(task: Pick<Task, "id" | "assigneeId" | "dueAt" | "dueHasTime" | "status">) {
  // A reassigned task must stop reminding the previous assignee.
  await prisma.reminder.deleteMany({ where: { kind: "TASK_DUE", targetId: task.id, NOT: { userId: task.assigneeId ?? undefined } } });
  const open = task.status === "TODO" || task.status === "IN_PROGRESS";
  if (!task.assigneeId || !task.dueAt || !task.dueHasTime || !open) {
    await clearReminders("TASK_DUE", task.id);
    return;
  }
  const assignee = await prisma.user.findUnique({ where: { id: task.assigneeId }, select: { reminderLeadMin: true } });
  await upsertReminder(task.assigneeId, "TASK_DUE", task.id, task.dueAt, assignee?.reminderLeadMin ?? 0);
}

export async function clearReminders(kind: ReminderKind, targetId: string) {
  await prisma.reminder.deleteMany({ where: { kind, targetId } });
}

/** Re-time a user's pending reminders after they change their lead time. */
export async function resyncUserReminders(userId: string) {
  const now = new Date();
  const [events, tasks] = await Promise.all([
    prisma.event.findMany({ where: { ownerId: userId, startAt: { gt: now } } }),
    prisma.task.findMany({ where: { assigneeId: userId, dueAt: { gt: now }, dueHasTime: true } }),
  ]);
  for (const e of events) await syncEventReminder(e);
  for (const t of tasks) await syncTaskReminder(t);
}

type ClaimedReminder = { id: string; companyId: string; userId: string; kind: ReminderKind; targetId: string; remindAt: Date };

/**
 * Delivers every reminder that is due. Rows are claimed atomically (FOR UPDATE SKIP LOCKED),
 * so several workers can run this concurrently without double-sending.
 */
export async function dispatchDue(now = new Date()): Promise<number> {
  const claimed = await prisma.$queryRaw<ClaimedReminder[]>`
    UPDATE "Reminder" SET "sentAt" = ${now}
    WHERE id IN (
      SELECT id FROM "Reminder"
      WHERE "sentAt" IS NULL AND "remindAt" <= ${now}
      ORDER BY "remindAt"
      LIMIT ${BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, "companyId", "userId", kind, "targetId", "remindAt"`;

  let delivered = 0;
  for (const r of claimed) {
    try {
      const company = await getCompany(r.companyId);
      if (company?.status === "ACTIVE" && (await asCompany(r.companyId, () => deliver(r, now)))) delivered++;
    } catch (err) {
      console.error(`[reminders] failed to deliver ${r.id}`, err);
    }
  }
  return delivered;
}

const relative = (at: Date, now: Date) => (at > now ? `in ${formatDistanceStrict(at, now)}` : `${formatDistanceStrict(now, at)} ago`);

async function deliver(r: ClaimedReminder, now: Date): Promise<boolean> {
  // Way past its time (e.g. the worker was down): skip rather than ping late. Snoozed reminders are re-timed, so they pass.
  if (now.getTime() - new Date(r.remindAt).getTime() > STALE_AFTER_MS) return false;
  if (r.kind === "EVENT_START") {
    const event = await prisma.event.findFirst({ where: { id: r.targetId, ownerId: r.userId } });
    if (!event || event.endAt <= now) return false; // over already
    const when = event.startAt > now ? `starts ${relative(event.startAt, now)}` : `started ${relative(event.startAt, now)}`;
    await notify(
      r.userId,
      "event.starting",
      { eventId: event.id, title: event.title, startAt: event.startAt.toISOString(), taskId: event.taskId },
      reminderEmail({ title: event.title, whenText: when, path: "/" }),
    );
    return true;
  }

  const task = await prisma.task.findFirst({ where: { id: r.targetId, assigneeId: r.userId, status: { in: ["TODO", "IN_PROGRESS"] } } });
  if (!task?.dueAt) return false; // done, reassigned or no longer due
  const when = task.dueAt > now ? `is due ${relative(task.dueAt, now)}` : `was due ${relative(task.dueAt, now)}`;
  await notify(
    r.userId,
    "task.due",
    { taskId: task.id, title: task.title, dueAt: task.dueAt.toISOString() },
    reminderEmail({ title: task.title, whenText: when, path: `/tasks?task=${task.id}` }),
  );
  return true;
}
