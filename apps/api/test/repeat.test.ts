import { describe, expect, it } from "vitest";
import { repeatSchema, type RepeatInput } from "@orbit/shared";
import { finishedBy, occurrences } from "../src/lib/repeat";

const rule = (r: RepeatInput) => repeatSchema.parse(r);
/** Local "YYYY-MM-DD HH:mm" of each start in a timezone. */
const local = (dates: Date[], tz: string) =>
  dates.map((d) => new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d));
const far = new Date("2030-01-01T00:00:00Z");

describe("repeat rules", () => {
  it("daily and every N days, ending after N times or on a date", () => {
    const first = new Date("2026-12-14T02:00:00Z"); // Mon 09:00 in Jakarta
    expect(local(occurrences(rule({ freq: "daily", ends: { type: "after", count: 3 } }), first, "Asia/Jakarta", far), "Asia/Jakarta")).toEqual([
      "2026-12-14 09:00",
      "2026-12-15 09:00",
      "2026-12-16 09:00",
    ]);
    expect(local(occurrences(rule({ freq: "daily", interval: 3, ends: { type: "on", date: "2026-12-21" } }), first, "Asia/Jakarta", far), "Asia/Jakarta")).toEqual([
      "2026-12-14 09:00",
      "2026-12-17 09:00",
      "2026-12-20 09:00",
    ]);
  });

  it("weekly on chosen days, every other week, starting mid-week", () => {
    const first = new Date("2026-12-16T02:00:00Z"); // Wed
    const r = rule({ freq: "weekly", interval: 2, weekdays: [0, 2, 4], ends: { type: "after", count: 5 } });
    expect(local(occurrences(r, first, "Asia/Jakarta", far), "Asia/Jakarta")).toEqual([
      "2026-12-16 09:00", // Wed (first)
      "2026-12-18 09:00", // Fri
      "2026-12-28 09:00", // Mon, two weeks on
      "2026-12-30 09:00",
      "2027-01-01 09:00",
    ]);
  });

  it("keeps the wall-clock time across daylight saving", () => {
    const first = new Date("2027-03-12T08:00:00Z"); // Fri 09:00 in Amsterdam (UTC+1); DST starts 28 Mar
    const starts = occurrences(rule({ freq: "weekly", ends: { type: "after", count: 4 } }), first, "Europe/Amsterdam", far);
    expect(local(starts, "Europe/Amsterdam").map((s) => s.slice(11))).toEqual(["09:00", "09:00", "09:00", "09:00"]);
    expect(starts[3].toISOString()).toBe("2027-04-02T07:00:00.000Z"); // UTC+2 by then
  });

  it("monthly on the date (skipping short months) or on the Nth / last weekday", () => {
    const tz = "UTC";
    expect(local(occurrences(rule({ freq: "monthly", ends: { type: "after", count: 3 } }), new Date("2027-01-31T10:00:00Z"), tz, far), tz)).toEqual([
      "2027-01-31 10:00",
      "2027-03-31 10:00", // no 31 Feb
      "2027-05-31 10:00",
    ]);
    // 2026-12-15 is the third Tuesday.
    expect(local(occurrences(rule({ freq: "monthly", monthlyBy: "weekday", ends: { type: "after", count: 3 } }), new Date("2026-12-15T10:00:00Z"), tz, far), tz)).toEqual([
      "2026-12-15 10:00",
      "2027-01-19 10:00",
      "2027-02-16 10:00",
    ]);
    // 2026-12-25 is the last Friday.
    expect(local(occurrences(rule({ freq: "monthly", monthlyBy: "weekday", ends: { type: "after", count: 3 } }), new Date("2026-12-25T10:00:00Z"), tz, far), tz)).toEqual([
      "2026-12-25 10:00",
      "2027-01-29 10:00",
      "2027-02-26 10:00",
    ]);
  });

  it("yearly, with 29 February only in leap years", () => {
    const tz = "UTC";
    expect(local(occurrences(rule({ freq: "yearly", ends: { type: "after", count: 2 } }), new Date("2028-02-29T00:00:00Z"), tz, new Date("2040-01-01")), tz)).toEqual([
      "2028-02-29 00:00",
      "2032-02-29 00:00",
    ]);
  });

  it("stop at `until`, and know when a series has nothing left", () => {
    const first = new Date("2026-12-14T09:00:00Z");
    const never = rule({ freq: "daily" });
    expect(occurrences(never, first, "UTC", new Date("2026-12-17T00:00:00Z"))).toHaveLength(3);
    expect(finishedBy(never, first, "UTC", far, null)).toBe(false);
    expect(finishedBy(rule({ freq: "daily", ends: { type: "after", count: 3 } }), first, "UTC", new Date("2026-12-20"), null)).toBe(true);
    expect(finishedBy(rule({ freq: "daily", ends: { type: "on", date: "2026-12-31" } }), first, "UTC", new Date("2026-12-20"), null)).toBe(false);
    expect(finishedBy(never, first, "UTC", new Date("2026-12-20"), new Date("2026-12-18"))).toBe(true);
  });
});
