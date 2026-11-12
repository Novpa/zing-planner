import { TZDate } from "@date-fns/tz";
import { addDays, format, isWeekend, startOfDay } from "date-fns";
import type { Prisma, User } from "@prisma/client";
import type { z } from "zod";
import type { ReportDTO, reportQuerySchema } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import { visibleSpaceWhere } from "./spaces.service";
import { trackedMinutesByTask } from "./tasks.service";

type ReportQuery = z.output<typeof reportQuerySchema>;
type Interval = { start: Date; end: Date };
type Day = Interval & { key: string };

const ESTIMATE_TASKS_SHOWN = 10;

/** Minutes of [start, end) that fall inside `window`. */
function minutesIn(start: Date, end: Date, window: Interval) {
  const ms = Math.min(end.getTime(), window.end.getTime()) - Math.max(start.getTime(), window.start.getTime());
  return Math.max(0, ms / 60_000);
}

/** Calendar days covering [from, to) in the given timezone. */
function localDays(from: Date, to: Date, tz: string): Day[] {
  const days: Day[] = [];
  for (let d = startOfDay(new TZDate(from, tz)); d < to; d = addDays(d, 1)) {
    const next = addDays(d, 1);
    days.push({ key: format(d, "yyyy-MM-dd"), start: new Date(d.getTime()), end: new Date(next.getTime()) });
  }
  return days;
}

function safeTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Working minutes that have already elapsed in [from, to): weekdays × the user's work hours, in their timezone. */
export function capacityMinutes(user: Pick<User, "timezone" | "workStartMin" | "workEndMin">, from: Date, to: Date, now = new Date()) {
  const tz = safeTimezone(user.timezone);
  const end = new Date(Math.min(to.getTime(), now.getTime()));
  let total = 0;
  for (const day of localDays(from, end, tz)) {
    if (isWeekend(new TZDate(day.start, tz))) continue;
    const work = {
      start: new Date(day.start.getTime() + user.workStartMin * 60_000),
      end: new Date(day.start.getTime() + user.workEndMin * 60_000),
    };
    total += minutesIn(work.start, work.end, { start: from, end });
  }
  return Math.round(total);
}

const PRIVATE = { id: "private", name: "🔒 Private lists", color: "#94a3b8" };

/** Lists in private spaces the caller isn't in: team reports count their time but don't name them. */
async function hiddenListIds(auth: AccessClaims): Promise<Set<string>> {
  if (auth.role === "ADMIN") return new Set();
  const hidden = await prisma.project.findMany({ where: { NOT: { space: visibleSpaceWhere(auth) } }, select: { id: true } });
  return new Set(hidden.map((p) => p.id));
}

async function resolveUsers(auth: AccessClaims, scope: ReportQuery["scope"]) {
  if (scope === "team") {
    if (auth.role === "MEMBER") throw new HttpError(403, "Team reports are for managers and admins", "forbidden");
    return prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  }
  return prisma.user.findMany({ where: { id: auth.sub } });
}

function overdueWhere(userIds: string[], now: Date, todayStart: Date): Prisma.TaskWhereInput {
  return {
    assigneeId: { in: userIds },
    parentId: null,
    status: { in: ["TODO", "IN_PROGRESS"] },
    // Timed tasks are overdue once their time passes; date-only ones once their day is over.
    OR: [
      { dueHasTime: true, dueAt: { lt: now } },
      { dueHasTime: false, dueAt: { lt: todayStart } },
    ],
  };
}

export async function summary(auth: AccessClaims, { from, to, scope }: ReportQuery, now = new Date()): Promise<ReportDTO> {
  const [me, users] = await Promise.all([prisma.user.findUniqueOrThrow({ where: { id: auth.sub } }), resolveUsers(auth, scope)]);
  const tz = safeTimezone(me.timezone);
  const userIds = users.map((u) => u.id);
  const range = { start: from, end: to };
  const prevRange = { start: new Date(from.getTime() - (to.getTime() - from.getTime())), end: from };
  const days = localDays(from, to, tz);
  const todayStart = new Date(startOfDay(new TZDate(now, tz)).getTime());

  const overlapping = (r: Interval) => ({ startedAt: { lt: r.end }, OR: [{ endedAt: null }, { endedAt: { gt: r.start } }] });
  const [entries, prevEntries, events, completedTasks, prevCompleted, overdueTasks] = await Promise.all([
    prisma.timeEntry.findMany({
      where: { userId: { in: userIds }, ...overlapping(range) },
      include: { task: { select: { project: { select: { id: true, name: true, color: true } } } } },
    }),
    prisma.timeEntry.findMany({ where: { userId: { in: userIds }, ...overlapping(prevRange) }, select: { startedAt: true, endedAt: true } }),
    prisma.event.findMany({ where: { ownerId: { in: userIds }, allDay: false, startAt: { lt: to }, endAt: { gt: from } } }),
    prisma.task.findMany({
      where: { assigneeId: { in: userIds }, parentId: null, status: "DONE", completedAt: { gte: from, lt: to } },
      include: { project: { select: { id: true, name: true, color: true } } },
      orderBy: { completedAt: "desc" },
    }),
    prisma.task.count({ where: { assigneeId: { in: userIds }, parentId: null, status: "DONE", completedAt: { gte: prevRange.start, lt: prevRange.end } } }),
    prisma.task.findMany({ where: overdueWhere(userIds, now, todayStart), select: { assigneeId: true } }),
  ]);

  const endOf = (e: { endedAt: Date | null }) => e.endedAt ?? now; // a running timer counts up to now

  // --- By day
  const byDay = days.map((day) => ({
    date: day.key,
    trackedMin: Math.round(entries.reduce((m, e) => m + minutesIn(e.startedAt, endOf(e), day), 0)),
    plannedMin: Math.round(events.reduce((m, e) => m + minutesIn(e.startAt, e.endAt, day), 0)),
    completed: completedTasks.filter((t) => t.completedAt! >= day.start && t.completedAt! < day.end).length,
  }));

  // --- By project
  const projects = new Map<string, ReportDTO["byProject"][number]>();
  const hidden = await hiddenListIds(auth);
  const projectRow = (raw: { id: string; name: string; color: string } | null | undefined) => {
    const p = raw && hidden.has(raw.id) ? PRIVATE : raw;
    const key = p?.id ?? "none";
    if (!projects.has(key)) projects.set(key, { projectId: p?.id ?? null, name: p?.name ?? "No project", color: p?.color ?? null, trackedMin: 0, completed: 0 });
    return projects.get(key)!;
  };
  for (const e of entries) projectRow(e.task?.project).trackedMin += minutesIn(e.startedAt, endOf(e), range);
  for (const t of completedTasks) projectRow(t.project).completed++;
  const byProject = [...projects.values()]
    .map((p) => ({ ...p, trackedMin: Math.round(p.trackedMin) }))
    .filter((p) => p.trackedMin > 0 || p.completed > 0)
    .sort((a, b) => b.trackedMin - a.trackedMin || b.completed - a.completed);

  // --- By person (team only)
  const byPerson =
    scope === "team"
      ? users
          .map((u) => ({
            userId: u.id,
            name: u.name,
            avatarColor: u.avatarColor,
            trackedMin: Math.round(entries.filter((e) => e.userId === u.id).reduce((m, e) => m + minutesIn(e.startedAt, endOf(e), range), 0)),
            capacityMin: capacityMinutes(u, from, to, now),
            completed: completedTasks.filter((t) => t.assigneeId === u.id).length,
            overdueNow: overdueTasks.filter((t) => t.assigneeId === u.id).length,
          }))
          .sort((a, b) => b.trackedMin - a.trackedMin)
      : [];

  // --- Estimates vs actuals (all tracked time on the task, by anyone)
  const estimated = completedTasks.filter((t) => t.estimateMin);
  const tracked = await trackedMinutesByTask(estimated.map((t) => t.id));
  const compared = estimated
    .map((t) => ({ taskId: t.id, title: t.title, estimateMin: t.estimateMin!, trackedMin: tracked.get(t.id) ?? 0 }))
    .filter((t) => t.trackedMin > 0);
  const sumEstimate = compared.reduce((m, t) => m + t.estimateMin, 0);
  const sumTracked = compared.reduce((m, t) => m + t.trackedMin, 0);

  return {
    range: { from: from.toISOString(), to: to.toISOString(), timezone: tz },
    totals: {
      trackedMin: byDay.reduce((m, d) => m + d.trackedMin, 0),
      plannedMin: byDay.reduce((m, d) => m + d.plannedMin, 0),
      completed: completedTasks.length,
      overdueNow: overdueTasks.length,
      capacityMin: users.reduce((m, u) => m + capacityMinutes(u, from, to, now), 0),
    },
    previous: {
      trackedMin: Math.round(prevEntries.reduce((m, e) => m + minutesIn(e.startedAt, endOf(e), prevRange), 0)),
      completed: prevCompleted,
    },
    byDay,
    byProject,
    byPerson,
    estimates: { ratio: sumEstimate ? sumTracked / sumEstimate : null, tasks: compared.slice(0, ESTIMATE_TASKS_SHOWN) },
  };
}

// ---------- CSV export

/** Quote for CSV and neutralise spreadsheet formulas (=, +, -, @) in user-entered text. */
function csvCell(value: string | number | null | undefined) {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function timeEntriesCsv(auth: AccessClaims, { from, to, scope }: ReportQuery, now = new Date()): Promise<string> {
  const [me, users] = await Promise.all([prisma.user.findUniqueOrThrow({ where: { id: auth.sub } }), resolveUsers(auth, scope)]);
  const tz = safeTimezone(me.timezone);
  const byId = new Map(users.map((u) => [u.id, u]));
  const entries = await prisma.timeEntry.findMany({
    where: { userId: { in: [...byId.keys()] }, startedAt: { lt: to }, OR: [{ endedAt: null }, { endedAt: { gt: from } }] },
    include: { task: { select: { title: true, project: { select: { id: true, name: true } } } } },
    orderBy: { startedAt: "asc" },
  });
  const hidden = await hiddenListIds(auth);

  const local = (d: Date) => format(new TZDate(d, tz), "yyyy-MM-dd HH:mm");
  const header = ["Date", "Person", "Email", "Project", "Task", "Start", "End", "Minutes in range", "Source", "Note"];
  const rows = entries.map((e) => {
    const user = byId.get(e.userId)!;
    return [
      format(new TZDate(e.startedAt, tz), "yyyy-MM-dd"),
      user.name,
      user.email,
      ...(e.task?.project && hidden.has(e.task.project.id) ? [PRIVATE.name, "(private task)"] : [e.task?.project?.name ?? "", e.task?.title ?? ""]),
      local(e.startedAt),
      e.endedAt ? local(e.endedAt) : "running",
      Math.round(minutesIn(e.startedAt, e.endedAt ?? now, { start: from, end: to })),
      e.source.toLowerCase(),
      e.note ?? "",
    ];
  });
  // BOM so Excel opens UTF-8 names correctly.
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
