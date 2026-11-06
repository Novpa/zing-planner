import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "./quick-add";

// Friday Nov 6 2026, 10:00 local time
const now = new Date(2026, 10, 6, 10, 0);
const ctx = {
  now,
  projects: [
    { id: "p1", name: "Website Redesign" },
    { id: "p2", name: "Marketing" },
  ],
  users: [
    { id: "u1", name: "Sam Member" },
    { id: "u2", name: "Morgan Manager" },
  ],
};

describe("parseQuickAdd", () => {
  it("parses the full example", () => {
    const r = parseQuickAdd("Review deck tomorrow 3pm 1h #marketing !high @sam", ctx);
    expect(r.title).toBe("Review deck");
    expect(r.dueAt).toEqual(new Date(2026, 10, 7, 15, 0));
    expect(r.dueHasTime).toBe(true);
    expect(r.estimateMin).toBe(60);
    expect(r.projectId).toBe("p2");
    expect(r.priority).toBe("HIGH");
    expect(r.assigneeId).toBe("u1");
    expect(r.chips.map((c) => c.kind)).toEqual(["date", "project", "assignee", "priority", "estimate"]);
  });

  it("keeps plain text as the title", () => {
    const r = parseQuickAdd("Buy coffee beans", ctx);
    expect(r).toMatchObject({ title: "Buy coffee beans", dueAt: null, estimateMin: null, projectId: null, chips: [] });
  });

  it("treats date-only as all day, and swallows connecting words", () => {
    const r = parseQuickAdd("Send invoice by Monday", ctx);
    expect(r.title).toBe("Send invoice");
    expect(r.dueAt).toEqual(new Date(2026, 10, 9));
    expect(r.dueHasTime).toBe(false);
    expect(r.chips[0]).toEqual({ kind: "date", label: "Mon" });
  });

  it("matches project prefixes and first names", () => {
    const r = parseQuickAdd("Fix header #web @morgan", ctx);
    expect(r).toMatchObject({ title: "Fix header", projectId: "p1", assigneeId: "u2" });
  });

  it("leaves unknown tags and mentions in the title", () => {
    const r = parseQuickAdd("Email @nobody about #unknown", ctx);
    expect(r).toMatchObject({ title: "Email @nobody about #unknown", projectId: null, assigneeId: null });
  });

  it("parses duration formats", () => {
    expect(parseQuickAdd("A 90m", ctx).estimateMin).toBe(90);
    expect(parseQuickAdd("A for 1.5h", ctx).estimateMin).toBe(90);
    expect(parseQuickAdd("A 1h30m", ctx).estimateMin).toBe(90);
    expect(parseQuickAdd("A 2 hours", ctx).estimateMin).toBe(120);
    expect(parseQuickAdd("A for 1.5h", ctx).title).toBe("A");
  });

  it("supports numeric priorities and ignores unknown ones", () => {
    expect(parseQuickAdd("Outage !1", ctx).priority).toBe("URGENT");
    expect(parseQuickAdd("Wow!", ctx)).toMatchObject({ title: "Wow!", priority: null });
  });

  it("labels today with time", () => {
    const r = parseQuickAdd("Standup at 4:30pm", ctx);
    expect(r.title).toBe("Standup");
    expect(r.chips[0]).toEqual({ kind: "date", label: "Today 4:30pm" });
  });
});

describe("parseDuration", () => {
  it("parses common formats", async () => {
    const { parseDuration } = await import("./quick-add");
    expect(parseDuration("90")).toBe(90);
    expect(parseDuration("45m")).toBe(45);
    expect(parseDuration("1.5h")).toBe(90);
    expect(parseDuration("1h 30m")).toBe(90);
    expect(parseDuration("2 hours")).toBe(120);
    expect(parseDuration("soon")).toBeNull();
    expect(parseDuration("")).toBeNull();
  });
});

describe("formatElapsed", () => {
  it("formats minutes and hours", async () => {
    const { formatElapsed } = await import("./time");
    expect(formatElapsed(42_000)).toBe("0:42");
    expect(formatElapsed(12 * 60_000 + 5_000)).toBe("12:05");
    expect(formatElapsed(3_723_000)).toBe("1:02:03");
    expect(formatElapsed(-5)).toBe("0:00");
  });
});
