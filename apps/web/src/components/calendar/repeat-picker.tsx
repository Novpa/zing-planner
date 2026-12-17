"use client";

import { useId, useState } from "react";
import { addMonths, format } from "date-fns";
import { describeRepeat, REPEAT_MAX_COUNT, WEEKDAY_NAMES, weekdayIndex, weekOfMonth, type Repeat } from "@orbit/shared";
import { cn } from "@/lib/cn";
import { Input } from "@/components/ui";

const ORDINALS = ["first", "second", "third", "fourth", "last"];

/** Google Calendar's quick choices, worded for the block's own date. */
function presets(start: Date): { key: string; label: string; value: Repeat | null }[] {
  const wd = weekdayIndex(start);
  const never = { type: "never" } as const;
  return [
    { key: "none", label: "Doesn't repeat", value: null },
    { key: "daily", label: "Daily", value: { freq: "daily", interval: 1, ends: never } },
    { key: "weekdays", label: "Every weekday (Monday to Friday)", value: { freq: "weekly", interval: 1, weekdays: [0, 1, 2, 3, 4], ends: never } },
    { key: "weekly", label: `Weekly on ${WEEKDAY_NAMES[wd]}`, value: { freq: "weekly", interval: 1, weekdays: [wd], ends: never } },
    { key: "monthly", label: `Monthly on day ${start.getDate()}`, value: { freq: "monthly", interval: 1, monthlyBy: "date", ends: never } },
    {
      key: "monthly-weekday",
      label: `Monthly on the ${ORDINALS[weekOfMonth(start)]} ${WEEKDAY_NAMES[wd]}`,
      value: { freq: "monthly", interval: 1, monthlyBy: "weekday", ends: never },
    },
    { key: "yearly", label: `Annually on ${format(start, "MMMM d")}`, value: { freq: "yearly", interval: 1, ends: never } },
  ];
}

/** Rules that mean the same thing compare equal (a weekly rule without days means the start's day). */
function same(a: Repeat | null, b: Repeat | null, start: Date) {
  if (!a || !b) return a === b;
  const norm = (r: Repeat) => ({
    ...r,
    weekdays: r.freq === "weekly" ? [...(r.weekdays?.length ? r.weekdays : [weekdayIndex(start)])].sort() : undefined,
    monthlyBy: r.freq === "monthly" ? (r.monthlyBy ?? "date") : undefined,
  });
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** "Repeat": a quick choice, or Custom (every N days/weeks/months/years, which days, when it ends). */
export function RepeatPicker({ value, onChange, start }: { value: Repeat | null; onChange: (r: Repeat | null) => void; start: Date }) {
  const id = useId();
  const options = presets(start);
  const preset = options.find((o) => same(o.value, value, start));
  const [custom, setCustom] = useState(!preset);
  const selected = custom ? "custom" : (preset?.key ?? "custom");

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        Repeat
      </label>
      <select
        id={id}
        value={selected}
        onChange={(e) => {
          if (e.target.value === "custom") {
            setCustom(true);
            onChange(value ?? { freq: "weekly", interval: 1, weekdays: [weekdayIndex(start)], ends: { type: "never" } });
          } else {
            setCustom(false);
            onChange(options.find((o) => o.key === e.target.value)!.value);
          }
        }}
        className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm"
      >
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
        <option value="custom">{custom && value ? `Custom: ${describeRepeat(value, start)}` : "Custom…"}</option>
      </select>
      {custom && value && <CustomRepeat value={value} onChange={onChange} start={start} />}
      {value && !custom && value.ends.type !== "never" && <p className="mt-1 text-xs text-muted">{describeRepeat(value, start)}</p>}
    </div>
  );
}

const UNITS = { daily: "day", weekly: "week", monthly: "month", yearly: "year" } as const;
const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

function CustomRepeat({ value, onChange, start }: { value: Repeat; onChange: (r: Repeat) => void; start: Date }) {
  const name = useId();
  const set = (patch: Partial<Repeat>) => onChange({ ...value, ...patch } as Repeat);
  const days = value.weekdays?.length ? value.weekdays : [weekdayIndex(start)];
  const endDate = value.ends.type === "on" ? value.ends.date : format(addMonths(start, 3), "yyyy-MM-dd");
  const count = value.ends.type === "after" ? value.ends.count : 10;

  return (
    <div className="mt-2 space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="flex items-center gap-2">
        Every
        <Input
          type="number"
          min={1}
          max={99}
          aria-label="Repeat every"
          value={value.interval}
          onChange={(e) => set({ interval: Math.min(99, Math.max(1, Number(e.target.value) || 1)) })}
          className="h-8 w-16"
        />
        <select
          aria-label="Unit"
          value={value.freq}
          onChange={(e) => {
            const freq = e.target.value as Repeat["freq"];
            set({ freq, weekdays: freq === "weekly" ? days : undefined, monthlyBy: freq === "monthly" ? "date" : undefined });
          }}
          className="h-8 rounded-lg border border-border bg-surface px-1.5"
        >
          {Object.entries(UNITS).map(([f, unit]) => (
            <option key={f} value={f}>
              {unit}
              {value.interval === 1 ? "" : "s"}
            </option>
          ))}
        </select>
      </div>

      {value.freq === "weekly" && (
        <div role="group" aria-label="On these days" className="flex gap-1">
          {DAY_LETTERS.map((letter, i) => {
            const on = days.includes(i);
            return (
              <button
                key={i}
                type="button"
                aria-pressed={on}
                aria-label={WEEKDAY_NAMES[i]}
                // At least one day stays picked.
                onClick={() => set({ weekdays: on ? (days.length > 1 ? days.filter((d) => d !== i) : days) : [...days, i].sort() })}
                className={cn("size-8 rounded-full text-xs font-medium", on ? "bg-accent text-accent-foreground" : "bg-foreground/[0.06] text-muted hover:text-foreground")}
              >
                {letter}
              </button>
            );
          })}
        </div>
      )}

      {value.freq === "monthly" && (
        <select
          aria-label="On"
          value={value.monthlyBy ?? "date"}
          onChange={(e) => set({ monthlyBy: e.target.value as "date" | "weekday" })}
          className="h-8 w-full rounded-lg border border-border bg-surface px-1.5"
        >
          <option value="date">On day {start.getDate()}</option>
          <option value="weekday">
            On the {ORDINALS[weekOfMonth(start)]} {WEEKDAY_NAMES[weekdayIndex(start)]}
          </option>
        </select>
      )}

      <fieldset className="space-y-1.5">
        <legend className="mb-1 font-medium">Ends</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name={name} className="size-4 accent-[var(--accent)]" checked={value.ends.type === "never"} onChange={() => set({ ends: { type: "never" } })} />
          Never
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name={name} className="size-4 accent-[var(--accent)]" checked={value.ends.type === "on"} onChange={() => set({ ends: { type: "on", date: endDate } })} />
          On
          <Input
            type="date"
            aria-label="Last day"
            value={endDate}
            min={format(start, "yyyy-MM-dd")}
            onChange={(e) => e.target.value && set({ ends: { type: "on", date: e.target.value } })}
            className="h-8 w-auto"
          />
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name={name} className="size-4 accent-[var(--accent)]" checked={value.ends.type === "after"} onChange={() => set({ ends: { type: "after", count } })} />
          After
          <Input
            type="number"
            min={1}
            max={REPEAT_MAX_COUNT}
            aria-label="Number of times"
            value={count}
            onChange={(e) => set({ ends: { type: "after", count: Math.min(REPEAT_MAX_COUNT, Math.max(1, Number(e.target.value) || 1)) } })}
            className="h-8 w-20"
          />
          times
        </label>
      </fieldset>
      <p className="text-xs text-muted">{describeRepeat(value, start)}</p>
    </div>
  );
}
