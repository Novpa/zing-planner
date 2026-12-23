import { donorSummary, type NotificationPayloads, type NotificationType, type PushMessage, type PushStatusDTO, type PushSubscriptionInput } from "@orbit/shared";
import type { ReminderKind } from "@prisma/client";
import { env } from "../lib/env";
import { notFound, HttpError } from "../lib/http";
import { prisma } from "../lib/prisma";
import { pushEnabled, sendPush } from "../lib/push";
import type { AccessClaims } from "../lib/tokens";

export async function status(auth: AccessClaims): Promise<PushStatusDTO> {
  const devices = await prisma.pushSubscription.findMany({ where: { userId: auth.sub }, orderBy: { createdAt: "asc" } });
  return {
    enabled: pushEnabled(),
    publicKey: env.vapidPublicKey ?? null,
    devices: devices.map((d) => ({ id: d.id, endpoint: d.endpoint, label: d.deviceLabel, createdAt: d.createdAt.toISOString(), lastSuccessAt: d.lastSuccessAt?.toISOString() ?? null })),
  };
}

/** Registers this browser for the caller. The same browser re-subscribing (or a new person on it) takes it over. */
export async function subscribe(auth: AccessClaims, input: PushSubscriptionInput) {
  if (!pushEnabled()) throw new HttpError(503, "Push notifications aren't set up on the server", "push_disabled");
  const data = { userId: auth.sub, p256dh: input.keys.p256dh, auth: input.keys.auth, deviceLabel: input.deviceLabel ?? null };
  await prisma.pushSubscription.upsert({ where: { endpoint: input.endpoint }, create: { endpoint: input.endpoint, ...data }, update: data });
}

export async function unsubscribe(auth: AccessClaims, endpoint: string) {
  await prisma.pushSubscription.deleteMany({ where: { userId: auth.sub, endpoint } });
}

export async function removeDevice(auth: AccessClaims, id: string) {
  const { count } = await prisma.pushSubscription.deleteMany({ where: { userId: auth.sub, id } });
  if (!count) throw notFound("Device");
}

/** Sends to every device of the user; forgets devices the browser has revoked. Never throws. */
export async function pushToUser(userId: string, message: PushMessage): Promise<number> {
  if (!pushEnabled()) return 0;
  const devices = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;
  await Promise.all(
    devices.map(async (d) => {
      const result = await sendPush(d, message);
      if (result === "ok") {
        sent++;
        await prisma.pushSubscription.update({ where: { id: d.id }, data: { lastSuccessAt: new Date() } }).catch(() => {});
      } else if (result === "gone") {
        await prisma.pushSubscription.delete({ where: { id: d.id } }).catch(() => {});
      }
    }),
  );
  return sent;
}

export async function sendTest(auth: AccessClaims) {
  const sent = await pushToUser(auth.sub, { title: "Zing Planner notifications are on 🎉", body: "Reminders, mentions and calls will show up like this.", url: "/settings", tag: "zing-test" });
  if (!sent) throw new HttpError(409, "No device of yours is set up for notifications yet", "no_devices");
  return { sent };
}

const clock = (iso: string) => new Date(iso);

/** The system-notification version of an in-app notification. */
export function messageFor<T extends NotificationType>(type: T, p: NotificationPayloads[T], timezone: string): PushMessage {
  const time = (iso: string) => clock(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone });
  switch (type) {
    case "event.starting": {
      const e = p as NotificationPayloads["event.starting"];
      return {
        title: e.title,
        body: `Starts at ${time(e.startAt)}`,
        url: e.taskId ? `/tasks?task=${e.taskId}` : "/calendar",
        tag: `event-${e.eventId}`,
        reminder: { kind: "EVENT_START", targetId: e.eventId, taskId: e.taskId },
      };
    }
    case "task.due": {
      const t = p as NotificationPayloads["task.due"];
      return { title: t.title, body: `Due at ${time(t.dueAt)}`, url: `/tasks?task=${t.taskId}`, tag: `task-${t.taskId}`, reminder: { kind: "TASK_DUE", targetId: t.taskId, taskId: t.taskId } };
    }
    case "task.assigned": {
      const t = p as NotificationPayloads["task.assigned"];
      return { title: "New task for you", body: `${t.byName} assigned you “${t.title}”`, url: `/tasks?task=${t.taskId}`, tag: `assigned-${t.taskId}` };
    }
    case "chat.mention": {
      const m = p as NotificationPayloads["chat.mention"];
      // In a DM the "channel name" is the sender, so just show who wrote.
      const title = m.channelName === m.byName ? m.byName : `${m.byName} in ${m.channelName}`;
      return { title, body: m.preview, url: `/chat/${m.channelId}`, tag: `mention-${m.messageId}` };
    }
    case "note.mention": {
      const m = p as NotificationPayloads["note.mention"];
      return { title: `${m.byName} mentioned you`, body: `in “${m.title}”`, url: `/notes/${m.noteId}`, tag: `note-mention-${m.noteId}` };
    }
    case "donors.ready": {
      const r = p as NotificationPayloads["donors.ready"];
      return { title: r.status === "done" ? "Donor research is ready" : "Donor research didn't run", body: donorSummary(r), url: `/donors/runs/${r.runId}`, tag: `donors-${r.runId}` };
    }
    default: {
      const d = p as NotificationPayloads["digest"];
      const parts = [d.dueToday && `${d.dueToday} due today`, d.overdue && `${d.overdue} overdue`, d.events && `${d.events} on your calendar`].filter(Boolean);
      return { title: "Your day in Zing Planner", body: parts.length ? parts.join(" · ") : "Nothing due today. Enjoy!", url: "/", tag: "digest" };
    }
  }
}

/** "Snooze 10 min" from a notification: the same reminder fires again later. */
export async function snooze(auth: AccessClaims, { kind, targetId, minutes }: { kind: ReminderKind; targetId: string; minutes: number }) {
  const remindAt = new Date(Date.now() + minutes * 60_000);
  await prisma.reminder.upsert({
    where: { userId_kind_targetId: { userId: auth.sub, kind, targetId } },
    create: { userId: auth.sub, kind, targetId, remindAt },
    update: { remindAt, sentAt: null },
  });
  return { remindAt: remindAt.toISOString() };
}
