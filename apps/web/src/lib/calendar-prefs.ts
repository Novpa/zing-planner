"use client";

import { useCallback, useSyncExternalStore } from "react";

export type CalendarDensity = "compact" | "comfortable" | "spacious";
export type CalendarEventStyle = "tinted" | "solid" | "outline";
export interface CalendarPrefs {
  density: CalendarDensity;
  eventStyle: CalendarEventStyle;
}

const KEY = "orbit.calendar-prefs.v1";
const DEFAULTS: CalendarPrefs = { density: "comfortable", eventStyle: "tinted" };
const listeners = new Set<() => void>();
let cached: CalendarPrefs | null = null;

function read(): CalendarPrefs {
  if (cached) return cached;
  try {
    cached = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    cached = DEFAULTS; // private mode / blocked storage: just use defaults
  }
  return cached!;
}

/** How calendars look on this device (block size and style). Shared by Calendar and Today, kept in sync live. */
export function useCalendarPrefs(): [CalendarPrefs, (patch: Partial<CalendarPrefs>) => void] {
  const prefs = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => DEFAULTS,
  );
  const update = useCallback((patch: Partial<CalendarPrefs>) => {
    cached = { ...read(), ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(cached));
    } catch {
      /* not persisted, still applied for this session */
    }
    listeners.forEach((l) => l());
  }, []);
  return [prefs, update];
}
