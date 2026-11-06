"use client";

import { useQuery } from "@tanstack/react-query";
import { addDays, addMonths, addWeeks, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import type { ReportDTO } from "@orbit/shared";
import { api } from "./api";

export const RANGE_PRESETS = {
  "this-week": "This week",
  "last-week": "Last week",
  "last-7": "Last 7 days",
  "last-30": "Last 30 days",
  "this-month": "This month",
  "last-month": "Last month",
} as const;
export type RangePreset = keyof typeof RANGE_PRESETS;

/** [from, to) in the browser's local time. */
export function presetRange(preset: RangePreset, now = new Date()): { from: Date; to: Date } {
  const today = startOfDay(now);
  const week = startOfWeek(now, { weekStartsOn: 1 });
  const month = startOfMonth(now);
  switch (preset) {
    case "this-week":
      return { from: week, to: addWeeks(week, 1) };
    case "last-week":
      return { from: addWeeks(week, -1), to: week };
    case "last-7":
      return { from: addDays(today, -6), to: addDays(today, 1) };
    case "last-30":
      return { from: addDays(today, -29), to: addDays(today, 1) };
    case "this-month":
      return { from: month, to: addMonths(month, 1) };
    case "last-month":
      return { from: addMonths(month, -1), to: month };
  }
}

export type ReportScope = "me" | "team";

const qs = (from: Date, to: Date, scope: ReportScope) =>
  new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), scope }).toString();

export function useReport(from: Date, to: Date, scope: ReportScope) {
  return useQuery({
    queryKey: ["report", from.toISOString(), to.toISOString(), scope],
    queryFn: () => api<{ report: ReportDTO }>(`/reports/summary?${qs(from, to, scope)}`).then((r) => r.report),
    placeholderData: (prev) => prev, // keep the frame while a new range loads
  });
}

/** Downloads the CSV. Pings /auth/me first so an expired access token is refreshed before the browser navigates. */
export async function downloadTimeCsv(from: Date, to: Date, scope: ReportScope) {
  await api("/auth/me");
  window.location.href = `/api/v1/reports/time-entries.csv?${qs(from, to, scope)}`;
}
