import { TZDate } from "@date-fns/tz";
import { addDays, format, startOfDay } from "date-fns";
import type { User } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { asCompany } from "../lib/tenant";
import { digestEmail } from "../emails/templates";
import { notify } from "./notifications.service";

/** The morning summary goes out between these local hours (later than that, today's is skipped). */
const DIGEST_FROM_HOUR = 8;
const DIGEST_UNTIL_HOUR = 12;

function localNow(user: Pick<User, "timezone">, now: Date) {
  try {
    return new TZDate(now, user.timezone);
  } catch {
    return new TZDate(now, "UTC");
  }
}

/** Sends today's digest to every user whose local morning it is and who hasn't had one yet. Returns how many were sent. */
export async function sendDueDigests(now = new Date()): Promise<number> {
  const users = await prisma.user.findMany({ where: { active: true, dailyDigest: true, passwordHash: { not: null }, company: { status: "ACTIVE" } } });
  let sent = 0;
  for (const user of users) {
    const local = localNow(user, now);
    const today = format(local, "yyyy-MM-dd");
    if (user.lastDigestOn === today || local.getHours() < DIGEST_FROM_HOUR) continue;

    // Claim today's digest first so overlapping runs can't send it twice.
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ lastDigestOn: null }, { lastDigestOn: { not: today } }] },
      data: { lastDigestOn: today },
    });
    if (!count || local.getHours() >= DIGEST_UNTIL_HOUR) continue;

    try {
      if (await asCompany(user.companyId, () => sendDigest(user, local))) sent++;
    } catch (err) {
      console.error(`[digest] failed for ${user.id}`, err);
    }
  }
  return sent;
}

async function sendDigest(user: User, local: TZDate): Promise<boolean> {
  const dayStart = startOfDay(local);
  const dayEnd = addDays(dayStart, 1);
  const [tasks, events] = await Promise.all([
    prisma.task.findMany({
      where: { assigneeId: user.id, status: { in: ["TODO", "IN_PROGRESS"] }, dueAt: { lt: dayEnd }, parentId: null },
      orderBy: { dueAt: "asc" },
    }),
    prisma.event.findMany({
      where: { ownerId: user.id, startAt: { lt: dayEnd }, endAt: { gt: dayStart } },
      orderBy: { startAt: "asc" },
    }),
  ]);
  if (!tasks.length && !events.length) return false;

  const timeIn = (d: Date) => format(new TZDate(d, user.timezone), "h:mm a");
  const overdue = tasks.filter((t) => t.dueAt! < dayStart).map((t) => ({ label: t.title, meta: `due ${format(new TZDate(t.dueAt!, user.timezone), "MMM d")}` }));
  const dueToday = tasks.filter((t) => t.dueAt! >= dayStart).map((t) => ({ label: t.title, meta: t.dueHasTime ? timeIn(t.dueAt!) : undefined }));
  const schedule = events.map((e) => ({ label: e.title, meta: e.allDay ? "all day" : `${timeIn(e.startAt)} – ${timeIn(e.endAt)}` }));

  await notify(
    user.id,
    "digest",
    { dueToday: dueToday.length, overdue: overdue.length, events: schedule.length },
    digestEmail({
      name: user.name.split(" ")[0],
      dateText: format(local, "EEEE, MMMM d"),
      overdue,
      dueToday,
      events: schedule,
    }),
  );
  return true;
}
