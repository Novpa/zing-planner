import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { capacityMinutes, summary } from "../src/services/reports.service";
import { resetDb, signedIn, spaceId, TEST_COMPANY } from "./helpers";

beforeEach(resetDb);

const utc = (d: number, h = 0, m = 0) => new Date(Date.UTC(2026, 0, d, h, m)); // January 2026; Jan 5 is a Monday

describe("capacity", () => {
  it("counts weekday working hours that have elapsed", () => {
    const user = { timezone: "UTC", workStartMin: 9 * 60, workEndMin: 18 * 60 };
    expect(capacityMinutes(user, utc(5), utc(12), utc(20))).toBe(5 * 540); // Mon–Fri, weekend excluded
    expect(capacityMinutes(user, utc(5), utc(12), utc(5, 12))).toBe(180); // only up to "now": Monday 09:00–12:00
  });
});

describe("summary", () => {
  it("buckets time by local day (splitting across midnight) and by project", async () => {
    const { user, agent } = await signedIn("u@x.io");
    await agent.patch("/api/v1/users/me").send({ timezone: "Asia/Jakarta" }); // UTC+7
    const project = await prisma.project.create({ data: { name: "Web", color: "#2a78d6", spaceId: await spaceId() } });
    const task = await prisma.task.create({ data: { title: "Build", creatorId: user.id, assigneeId: user.id, projectId: project.id } });
    await prisma.timeEntry.createMany({
      data: [
        // 23:00–01:00 Jakarta time on Mon Jan 5 → 60 min Monday, 60 min Tuesday
        { userId: user.id, taskId: task.id, startedAt: utc(5, 16), endedAt: utc(5, 18) },
        { userId: user.id, startedAt: utc(7, 2), endedAt: utc(7, 2, 30) }, // no project
      ],
    });

    const from = utc(4, 17); // Mon Jan 5 00:00 Jakarta
    const report = await summary({ sub: user.id, role: "MEMBER", companyId: TEST_COMPANY }, { from, to: new Date(from.getTime() + 7 * 86_400_000), scope: "me" });

    expect(report.range.timezone).toBe("Asia/Jakarta");
    expect(report.byDay).toHaveLength(7);
    expect(report.byDay.slice(0, 3).map((d) => [d.date, d.trackedMin])).toEqual([
      ["2026-01-05", 60],
      ["2026-01-06", 60],
      ["2026-01-07", 30],
    ]);
    expect(report.totals.trackedMin).toBe(150);
    expect(report.byProject.map((p) => [p.name, p.trackedMin])).toEqual([
      ["Web", 120],
      ["No project", 30],
    ]);
  });

  it("reports completions, estimate accuracy, overdue work and the previous period", async () => {
    const { user } = await signedIn("u@x.io");
    const base = { creatorId: user.id, assigneeId: user.id };
    const over = await prisma.task.create({ data: { ...base, title: "Took longer", estimateMin: 60, status: "DONE", completedAt: utc(6, 10) } });
    await prisma.task.create({ data: { ...base, title: "No time logged", estimateMin: 30, status: "DONE", completedAt: utc(6, 11) } });
    await prisma.task.create({ data: { ...base, title: "Last week", status: "DONE", completedAt: utc(1, 10) } });
    await prisma.task.create({ data: { ...base, title: "Late", dueAt: utc(2) } });
    await prisma.timeEntry.createMany({
      data: [
        { userId: user.id, taskId: over.id, startedAt: utc(5, 9), endedAt: utc(5, 10, 30) }, // 90 min on a 60 min estimate
        { userId: user.id, startedAt: utc(1, 9), endedAt: utc(1, 11) }, // previous period
      ],
    });

    const report = await summary({ sub: user.id, role: "MEMBER", companyId: TEST_COMPANY }, { from: utc(5), to: utc(12), scope: "me" });
    expect(report.totals).toMatchObject({ completed: 2, overdueNow: 1, trackedMin: 90 });
    expect(report.previous).toEqual({ trackedMin: 120, completed: 1 });
    expect(report.estimates.ratio).toBe(1.5);
    expect(report.estimates.tasks).toEqual([{ taskId: over.id, title: "Took longer", estimateMin: 60, trackedMin: 90 }]);
    expect(report.byDay.find((d) => d.date === "2026-01-06")?.completed).toBe(2);
    expect(report.byPerson).toEqual([]); // personal scope
  });

  it("limits team reports to managers and admins", async () => {
    const { agent: member } = await signedIn("m@x.io");
    const { agent: manager } = await signedIn("boss@x.io", "MANAGER");
    const qs = `from=${utc(5).toISOString()}&to=${utc(12).toISOString()}`;

    await member.get(`/api/v1/reports/summary?${qs}&scope=team`).expect(403);
    await member.get(`/api/v1/reports/summary?${qs}`).expect(200);
    const team = (await manager.get(`/api/v1/reports/summary?${qs}&scope=team`).expect(200)).body.report;
    expect(team.byPerson.map((p: { name: string }) => p.name).sort()).toEqual(["boss", "m"]);
    await manager.get(`/api/v1/reports/summary?from=${utc(5).toISOString()}&to=2026-06-01`).expect(400); // > 100 days
  });
});

describe("CSV export", () => {
  it("exports entries with escaped text and no formula injection", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const task = await prisma.task.create({ data: { title: 'Fix "quotes", commas', creatorId: user.id, assigneeId: user.id } });
    await prisma.timeEntry.createMany({
      data: [
        { userId: user.id, taskId: task.id, startedAt: utc(5, 9), endedAt: utc(5, 10), note: '=HYPERLINK("http://evil")' },
        { userId: user.id, startedAt: utc(6, 9), endedAt: utc(6, 9, 30), source: "CALENDAR" },
      ],
    });

    const res = await agent.get(`/api/v1/reports/time-entries.csv?from=${utc(5).toISOString()}&to=${utc(12).toISOString()}`).expect(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="?zing-planner-time-me-2026-01-05-to-2026-01-12\.csv"?$/);
    const lines = res.text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Date,Person,Email,Project,Task,Start,End,Minutes in range,Source,Note");
    expect(lines[1]).toBe(`2026-01-05,u,u@x.io,,"Fix ""quotes"", commas",2026-01-05 09:00,2026-01-05 10:00,60,timer,"'=HYPERLINK(""http://evil"")"`);
    expect(lines[2]).toBe("2026-01-06,u,u@x.io,,,2026-01-06 09:00,2026-01-06 09:30,30,calendar,");
  });
});
