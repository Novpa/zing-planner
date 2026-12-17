import { TZDate } from "@date-fns/tz";
import { addDays, addMonths, addWeeks, addYears, format, getDaysInMonth, startOfWeek } from "date-fns";
import { weekdayIndex, weekOfMonth, type Repeat } from "@orbit/shared";

/** More than a series can sensibly have before `until` (a safety net for the loop). */
const MAX_PERIODS = 20_000;

const at = (y: number, m: number, d: number, like: TZDate, tz: string) => new TZDate(y, m, d, like.getHours(), like.getMinutes(), tz);

/** The candidate starts in the k-th period of the rule (a day, week, month or year), in order. */
function period(r: Repeat, t0: TZDate, k: number, tz: string): TZDate[] {
  const n = k * r.interval;
  switch (r.freq) {
    case "daily": {
      const d = addDays(t0, n);
      return [at(d.getFullYear(), d.getMonth(), d.getDate(), t0, tz)];
    }
    case "weekly": {
      const week = addWeeks(startOfWeek(t0, { weekStartsOn: 1 }), n);
      const days = r.weekdays?.length ? [...new Set(r.weekdays)].sort((a, b) => a - b) : [weekdayIndex(t0)];
      return days.map((i) => {
        const d = addDays(week, i);
        return at(d.getFullYear(), d.getMonth(), d.getDate(), t0, tz);
      });
    }
    case "monthly": {
      const month = addMonths(new TZDate(t0.getFullYear(), t0.getMonth(), 1, tz), n);
      const days = getDaysInMonth(month);
      if (r.monthlyBy === "weekday") {
        const want = weekdayIndex(t0);
        const nth = weekOfMonth(t0);
        const firstMatch = 1 + ((want - weekdayIndex(month) + 7) % 7);
        let day = firstMatch + (nth === 4 ? 0 : nth * 7);
        if (nth === 4) while (day + 7 <= days) day += 7; // "last"
        return day <= days ? [at(month.getFullYear(), month.getMonth(), day, t0, tz)] : [];
      }
      // Day 31 in a 30-day month (or 29 Feb): skipped that month, as Google does.
      return t0.getDate() <= days ? [at(month.getFullYear(), month.getMonth(), t0.getDate(), t0, tz)] : [];
    }
    case "yearly": {
      const year = addYears(new TZDate(t0.getFullYear(), t0.getMonth(), 1, tz), n);
      return t0.getDate() <= getDaysInMonth(year) ? [at(year.getFullYear(), year.getMonth(), t0.getDate(), t0, tz)] : [];
    }
  }
}

/**
 * The starts of a series' blocks before `until`, in order. The first block is always `first`; the
 * rest follow the rule in `tz`'s wall-clock time (a 9:00 block stays at 9:00 across daylight saving).
 */
export function occurrences(r: Repeat, first: Date, tz: string, until: Date): Date[] {
  const t0 = new TZDate(first.getTime(), tz);
  const lastDay = r.ends.type === "on" ? r.ends.date : null;
  const limit = r.ends.type === "after" ? r.ends.count : Infinity;
  const out: Date[] = [];
  const seen = new Set<number>();
  const take = (d: TZDate) => {
    const time = d.getTime();
    if (time < t0.getTime() || seen.has(time)) return true;
    if (time >= until.getTime() || (lastDay && format(d, "yyyy-MM-dd") > lastDay) || out.length >= limit) return false;
    seen.add(time);
    out.push(new Date(time));
    return true;
  };
  take(t0);
  for (let k = 0; k < MAX_PERIODS; k++) {
    for (const d of period(r, t0, k, tz)) if (!take(d)) return out;
  }
  return out;
}

/** Whether a series has no blocks left after `until` (it ended on a date, after N times, or was cut off). */
export function finishedBy(r: Repeat, first: Date, tz: string, until: Date, untilAt: Date | null): boolean {
  if (untilAt && untilAt <= until) return true;
  if (r.ends.type === "on") return r.ends.date < format(new TZDate(until.getTime(), tz), "yyyy-MM-dd");
  if (r.ends.type === "after") return occurrences(r, first, tz, until).length >= r.ends.count;
  return false;
}
