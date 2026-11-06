"use client";

import { format, parseISO } from "date-fns";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { ReportDTO } from "@orbit/shared";
import { formatMinutes } from "@/lib/quick-add";
import { DataTable } from "./chart-card";

type Row = { date: string; label: string; hours: number; trackedMin: number; plannedMin: number; completed: number };

function toRows(byDay: ReportDTO["byDay"]): Row[] {
  const long = byDay.length > 10;
  return byDay.map((d) => ({
    ...d,
    label: format(parseISO(d.date), long ? "MMM d" : "EEE d"),
    hours: d.trackedMin / 60,
  }));
}

function HoursTooltip({ active, payload }: TooltipContentProps<number, string>) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as Row;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 text-muted">{format(parseISO(row.date), "EEEE, MMM d")}</p>
      <p className="flex items-center gap-2">
        <span className="h-0.5 w-3 rounded bg-chart" aria-hidden />
        <b className="text-sm font-semibold">{formatMinutes(row.trackedMin)}</b>
        <span className="text-muted">tracked</span>
      </p>
      <p className="mt-0.5 text-muted">
        {formatMinutes(row.plannedMin)} planned · {row.completed} done
      </p>
    </div>
  );
}

export function HoursChart({ byDay }: { byDay: ReportDTO["byDay"] }) {
  const rows = toRows(byDay);
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 4, left: -16, bottom: 0 }} barCategoryGap="25%">
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            tick={{ fill: "var(--muted)", fontSize: 11 }}
            interval="preserveStartEnd"
            minTickGap={12}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted)", fontSize: 11 }}
            tickFormatter={(h: number) => `${h}h`}
            allowDecimals={false}
            width={44}
          />
          <Tooltip cursor={{ fill: "var(--foreground)", fillOpacity: 0.05 }} content={(p) => <HoursTooltip {...(p as TooltipContentProps<number, string>)} />} />
          <Bar dataKey="hours" name="Tracked" fill="var(--chart-series)" radius={[4, 4, 0, 0]} maxBarSize={24} activeBar={{ fillOpacity: 0.8 }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HoursTable({ byDay }: { byDay: ReportDTO["byDay"] }) {
  return (
    <DataTable
      head={["Day", "Tracked", "Planned", "Done"]}
      rows={byDay.map((d) => [format(parseISO(d.date), "EEE, MMM d"), formatMinutes(d.trackedMin), formatMinutes(d.plannedMin), d.completed])}
    />
  );
}
