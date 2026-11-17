/**
 * Fills one account with ~4 weeks of realistic demo data so Reports, Time, Today and Calendar have
 * something to show. Everything is created in the user's own timezone and work hours.
 *
 *   npm run demo:user -w @orbit/api -- someone@company.com          # add demo data
 *   npm run demo:user -w @orbit/api -- someone@company.com --reset  # remove it again
 *
 * Demo rows are tagged so --reset removes only them: tasks/time entries carry DEMO_TAG, events use source "demo".
 */
import { TZDate } from "@date-fns/tz";
import { addDays, isWeekend } from "date-fns";
import type { Priority, TaskStatus, User } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { asCompany, asSystem } from "../src/lib/tenant";
import { syncEventReminder, syncTaskReminder } from "../src/services/reminders.service";

const DEMO_TAG = "Demo data";
const DEMO_SOURCE = "demo";
const DEMO_PROJECT = { name: "GayNav Website", color: "#0ea5e9" };

const [email, flag] = process.argv.slice(2);
if (!email) {
  console.error("Usage: npm run demo:user -w @orbit/api -- <email> [--reset]");
  process.exit(1);
}

let seed = 42;
const rand = () => (seed = (seed * 9301 + 49297) % 233280) / 233280; // deterministic, so reruns look the same

async function reset(userId: string) {
  const demoTasks = await prisma.task.findMany({ where: { creatorId: userId, description: DEMO_TAG }, select: { id: true } });
  const demoEvents = await prisma.event.findMany({ where: { ownerId: userId, source: DEMO_SOURCE }, select: { id: true } });
  const [entries, events, tasks, reminders] = await prisma.$transaction([
    prisma.timeEntry.deleteMany({ where: { userId, note: DEMO_TAG } }),
    prisma.event.deleteMany({ where: { ownerId: userId, source: DEMO_SOURCE } }),
    prisma.task.deleteMany({ where: { creatorId: userId, description: DEMO_TAG } }),
    // Only the reminders that belonged to demo rows; real ones are untouched.
    prisma.reminder.deleteMany({ where: { targetId: { in: [...demoTasks, ...demoEvents].map((r) => r.id) } } }),
  ]);
  console.log(`Removed ${tasks.count} tasks, ${entries.count} time entries, ${events.count} events, ${reminders.count} reminders.`);
}

async function main() {
  const user = await asSystem(() => prisma.user.findUnique({ where: { email: email.toLowerCase() } }));
  if (!user) throw new Error(`No user with email ${email}`);
  await asCompany(user.companyId, () => addDemo(user)); // demo data goes in their company
}

async function addDemo(user: User) {
  if (flag === "--reset") return reset(user.id);
  if (await prisma.timeEntry.count({ where: { userId: user.id, note: DEMO_TAG } })) {
    console.log(`${email} already has demo data. Run with --reset first to regenerate it.`);
    return;
  }

  const tz = user.timezone;
  const now = new Date();
  const todayLocal = new TZDate(now, tz);
  /** A moment on the local day `daysAgo` days back, at hh:mm in the user's timezone. */
  const at = (daysAgo: number, hh: number, mm = 0) => {
    const d = addDays(todayLocal, -daysAgo);
    return new Date(new TZDate(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, tz).getTime());
  };
  const weekdayAgo = (daysAgo: number) => !isWeekend(addDays(todayLocal, -daysAgo));
  /** Days ahead of the next two working days (skips weekends). */
  const [nextDay, dayAfter] = [1, 2, 3, 4, 5, 6, 7].filter((k) => weekdayAgo(-k));

  const space =
    (await prisma.space.findFirst({ where: { isPrivate: false }, orderBy: { position: "asc" } })) ??
    (await prisma.space.create({ data: { name: "General", emoji: "🏠", position: 1024 } }));
  const project =
    (await prisma.project.findFirst({ where: { name: DEMO_PROJECT.name } })) ??
    (await prisma.project.create({ data: { ...DEMO_PROJECT, spaceId: space.id, position: 99 * 1024 } }));
  const ops = await prisma.project.findFirst({ where: { name: "Internal Ops", archived: false } });

  // ---------- Tasks
  type Spec = {
    title: string;
    estimateMin: number;
    status: TaskStatus;
    priority?: Priority;
    /** completed: days ago it was finished (tracked = estimate × factor). open: due offset in days (+ future, − overdue). */
    daysAgo?: number;
    factor?: number;
    dueIn?: number;
    dueTime?: [number, number];
    ops?: boolean;
  };
  const specs: Spec[] = [
    { title: "Build city guide page template", estimateMin: 240, status: "DONE", daysAgo: 20, factor: 1.3 },
    { title: "Fix map marker clustering on mobile", estimateMin: 120, status: "DONE", daysAgo: 17, factor: 1.8, priority: "HIGH" },
    { title: "Optimize hero images (WebP + lazy load)", estimateMin: 90, status: "DONE", daysAgo: 15, factor: 0.7 },
    { title: "Add venue filter chips to search", estimateMin: 180, status: "DONE", daysAgo: 12, factor: 1.1 },
    { title: "Set up Sentry error tracking", estimateMin: 60, status: "DONE", daysAgo: 9, factor: 1.0, ops: true },
    { title: "Write SEO meta for 40 destination pages", estimateMin: 150, status: "DONE", daysAgo: 6, factor: 1.4 },
    { title: "Refactor auth middleware", estimateMin: 120, status: "DONE", daysAgo: 3, factor: 0.9 },
    { title: "Accessibility pass on search results", estimateMin: 90, status: "DONE", daysAgo: 1, factor: 1.25 },
    { title: "Implement community events calendar", estimateMin: 300, status: "IN_PROGRESS", dueIn: dayAfter + 1, priority: "HIGH" },
    { title: "Fix Safari date picker bug", estimateMin: 60, status: "TODO", dueIn: -2, priority: "URGENT" },
    { title: "Review PR: newsletter signup", estimateMin: 30, status: "TODO", dueIn: nextDay, dueTime: [16, 0] },
    { title: "Update privacy policy page", estimateMin: 45, status: "TODO", dueIn: -5, priority: "LOW" },
    { title: "Plan Q1 performance budget", estimateMin: 90, status: "TODO", ops: true },
    { title: "Prepare demo for venue partners", estimateMin: 60, status: "TODO", dueIn: dayAfter, dueTime: [10, 0], priority: "HIGH" },
  ];

  let position = 50_000;
  const tasks = [];
  for (const s of specs) {
    const due = s.dueIn === undefined ? null : s.dueTime ? at(-s.dueIn, ...s.dueTime) : at(-s.dueIn, 0);
    const task = await prisma.task.create({
      data: {
        title: s.title,
        description: DEMO_TAG,
        status: s.status,
        priority: s.priority ?? "MEDIUM",
        estimateMin: s.estimateMin,
        dueAt: s.status === "DONE" ? at(s.daysAgo! - 1, 0) : due,
        dueHasTime: s.status !== "DONE" && !!s.dueTime,
        completedAt: s.status === "DONE" ? at(s.daysAgo!, 16, 30) : null,
        projectId: s.ops && ops ? ops.id : project.id,
        creatorId: user.id,
        assigneeId: user.id,
        position: (position += 1024),
      },
    });
    await syncTaskReminder(task);
    tasks.push({ task, spec: s });
  }

  // ---------- Work to place: each finished task's tracked time, spread over the weekdays before it was done
  const work = new Map<number, { taskId: string | null; minutes: number }[]>(); // daysAgo -> slices
  const addWork = (daysAgo: number, taskId: string | null, minutes: number) => {
    if (!work.has(daysAgo)) work.set(daysAgo, []);
    work.get(daysAgo)!.push({ taskId, minutes });
  };
  for (const { task, spec } of tasks) {
    if (spec.status === "DONE") {
      let remaining = Math.round(spec.estimateMin * spec.factor!);
      let day = spec.daysAgo!;
      while (remaining > 0) {
        if (weekdayAgo(day)) {
          const chunk = Math.min(remaining, 90 + Math.floor(rand() * 5) * 15);
          addWork(day, task.id, chunk);
          remaining -= chunk;
        }
        day++;
      }
    } else if (spec.status === "IN_PROGRESS") {
      for (let day = 1; day <= 5; day++) if (weekdayAgo(day)) addWork(day, task.id, 60 + Math.floor(rand() * 4) * 15);
    }
  }

  // ---------- Day by day: meetings on the calendar + time entries
  const entries: { startedAt: Date; endedAt: Date; taskId: string | null; source: "TIMER" | "CALENDAR"; eventId?: string }[] = [];
  const meeting = async (title: string, start: Date, end: Date, logged: boolean, taskId: string | null = null) => {
    const event = await prisma.event.create({ data: { title, startAt: start, endAt: end, ownerId: user.id, source: DEMO_SOURCE, taskId } });
    if (logged) entries.push({ startedAt: start, endedAt: end, taskId, source: "CALENDAR", eventId: event.id });
    if (start > now) await syncEventReminder(event);
    return event;
  };

  for (let daysAgo = 28; daysAgo >= 1; daysAgo--) {
    if (!weekdayAgo(daysAgo)) continue;
    const isMonday = addDays(todayLocal, -daysAgo).getDay() === 1;
    await meeting("Team standup", at(daysAgo, 9, 30), at(daysAgo, 9, 45), true);
    if (isMonday) await meeting("Weekly planning", at(daysAgo, 10), at(daysAgo, 11), true);

    // Fill the day after the morning meetings, skipping lunch, until work hours end.
    let cursor = at(daysAgo, isMonday ? 11 : 10, Math.floor(rand() * 3) * 5);
    const lunch = { start: at(daysAgo, 12, 30), end: at(daysAgo, 13, 30) };
    const dayEnd = at(daysAgo, Math.floor(user.workEndMin / 60), user.workEndMin % 60);
    const slices = [...(work.get(daysAgo) ?? [])];
    // Top the day up to a realistic 6–7h: reviews/email (no task) and work on still-open tasks.
    const openTaskIds = tasks.filter((t) => t.spec.status !== "DONE").map((t) => t.task.id);
    const target = 360 + Math.floor(rand() * 5) * 15;
    let planned = slices.reduce((m, x) => m + x.minutes, 0) + 15 + (isMonday ? 60 : 0);
    while (planned < target) {
      const minutes = 30 + Math.floor(rand() * 5) * 15;
      slices.push({ taskId: rand() < 0.45 ? null : openTaskIds[Math.floor(rand() * openTaskIds.length)], minutes });
      planned += minutes;
    }

    for (const slice of slices) {
      if (cursor >= lunch.start && cursor < lunch.end) cursor = lunch.end;
      let end = new Date(cursor.getTime() + slice.minutes * 60_000);
      if (cursor < lunch.start && end > lunch.start) {
        entries.push({ startedAt: cursor, endedAt: lunch.start, taskId: slice.taskId, source: "TIMER" });
        end = new Date(lunch.end.getTime() + (end.getTime() - lunch.start.getTime()));
        cursor = lunch.end;
      }
      if (end > dayEnd) end = dayEnd;
      if (end <= cursor) break;
      entries.push({ startedAt: cursor, endedAt: end, taskId: slice.taskId, source: "TIMER" });
      cursor = new Date(end.getTime() + (10 + Math.floor(rand() * 4) * 5) * 60_000);
    }
  }

  // A few calendar blocks left unlogged → they show up as "Log time from your calendar?" on Today.
  const recentWeekdays = [1, 2, 3, 4, 5, 6].filter(weekdayAgo);
  if (recentWeekdays[0]) await meeting("Client call: venue partners", at(recentWeekdays[0], 15), at(recentWeekdays[0], 15, 45), false);
  if (recentWeekdays[1]) await meeting("1:1 with Morgan", at(recentWeekdays[1], 14), at(recentWeekdays[1], 14, 30), false);

  // Upcoming plan on the next two working days (plus later today if there's still time).
  const eventsTask = tasks.find((t) => t.spec.status === "IN_PROGRESS")!.task;
  const demoTask = tasks.find((t) => t.task.title.startsWith("Prepare demo"))!.task;
  const prTask = tasks.find((t) => t.task.title.startsWith("Review PR"))!.task;
  const upcoming: [string, number, [number, number], [number, number], string | null][] = [
    ["Design sync", 0, [15, 0], [15, 30], null],
    ["Team standup", -nextDay, [9, 30], [9, 45], null],
    ["Implement community events calendar", -nextDay, [10, 0], [12, 0], eventsTask.id],
    ["Review PR: newsletter signup", -nextDay, [13, 30], [14, 0], prTask.id],
    ["Sprint review", -nextDay, [15, 0], [16, 0], null],
    ["Team standup", -dayAfter, [9, 30], [9, 45], null],
    ["Prepare demo for venue partners", -dayAfter, [8, 45], [9, 30], demoTask.id],
    ["Implement community events calendar", -dayAfter, [10, 30], [12, 30], eventsTask.id],
    ["Client demo: venue partners", -dayAfter, [14, 0], [15, 0], null],
  ];
  for (const [title, daysAgo, s, e, taskId] of upcoming) {
    const start = at(daysAgo, ...s);
    if (start > now) await meeting(title, start, at(daysAgo, ...e), false, taskId);
  }

  await prisma.timeEntry.createMany({
    data: entries.map((e) => ({ ...e, userId: user.id, note: DEMO_TAG, eventId: e.eventId ?? null })),
  });

  const minutes = entries.reduce((m, e) => m + (e.endedAt.getTime() - e.startedAt.getTime()) / 60_000, 0);
  const eventCount = await prisma.event.count({ where: { ownerId: user.id, source: DEMO_SOURCE } });
  console.log(
    `Added for ${user.name} <${user.email}> (${tz}): ${tasks.length} tasks, ${entries.length} time entries ` +
      `(${Math.round(minutes / 60)}h over 4 weeks), ${eventCount} calendar blocks.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
