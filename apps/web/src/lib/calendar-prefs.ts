"use client";

import { useCallback, useSyncExternalStore } from "react";

export type CalendarDensity = "compact" | "comfortable" | "spacious";
export type CalendarEventStyle = "tinted" | "solid" | "outline";
export interface CalendarPrefs {
  density: CalendarDensity;
  eventStyle: CalendarEventStyle;
  /** Index into ZOOM_STEPS; unset = follow the block size. */
  zoom?: number;
}

/** Height of a 30-minute slot at each zoom step (px). The three block sizes are steps 1–3. */
export const ZOOM_STEPS = [20, 28, 40, 56, 80, 112] as const;
const DENSITY_STEP: Record<CalendarDensity, number> = { compact: 1, comfortable: 2, spacious: 3 };
export const zoomStep = (p: CalendarPrefs) => Math.min(ZOOM_STEPS.length - 1, Math.max(0, p.zoom ?? DENSITY_STEP[p.density]));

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
