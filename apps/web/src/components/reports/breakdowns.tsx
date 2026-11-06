"use client";

import { AlertTriangle } from "lucide-react";
import type { ReportDTO } from "@orbit/shared";
import { formatMinutes } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui";
import { DataTable } from "./chart-card";

/** Horizontal bars (magnitude = length, one hue). The project's own color is a dot beside its name. */
export function ProjectBars({ projects }: { projects: ReportDTO["byProject"] }) {
  const max = Math.max(1, ...projects.map((p) => p.trackedMin));
  if (!projects.length) return <p className="py-8 text-center text-sm text-muted">No time tracked in this period.</p>;
  return (
    <ul className="space-y-2.5">
      {projects.map((p) => (
        <li key={p.projectId ?? "none"} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3 text-sm" title={`${p.name}: ${formatMinutes(p.trackedMin)} · ${p.completed} done`}>
          <span className="flex min-w-0 items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: p.color ?? "var(--muted)" }} aria-hidden />
            <span className="truncate">{p.name}</span>
          </span>
          {/* Bar length must stay proportional: it never shrinks to make room for its label. */}
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-3.5 shrink-0 rounded-r bg-chart" style={{ width: `${(p.trackedMin / max) * 72}%`, minWidth: p.trackedMin ? 3 : 0 }} />
            <span className="shrink-0 text-xs tabular-nums text-muted">{formatMinutes(p.trackedMin)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ProjectTable({ projects }: { projects: ReportDTO["byProject"] }) {
  return <DataTable head={["Project", "Tracked", "Done"]} rows={projects.map((p) => [p.name, formatMinutes(p.trackedMin), p.completed])} />;
}

/** One row per person: tracked time against their working-hours capacity. */
export function TeamTable({ people }: { people: ReportDTO["byPerson"] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-xs text-muted">
          <th className="py-2 font-medium">Person</th>
          <th className="py-2 font-medium">Utilization</th>
          <th className="py-2 text-right font-medium">Tracked</th>
          <th className="py-2 text-right font-medium">Done</th>
          <th className="py-2 text-right font-medium">Overdue</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {people.map((p) => {
          const ratio = p.capacityMin ? p.trackedMin / p.capacityMin : 0;
          const over = ratio > 1.1;
          return (
            <tr key={p.userId} className="border-b border-border last:border-0">
              <td className="py-2">
                <span className="flex items-center gap-2">
                  <Avatar name={p.name} color={p.avatarColor} size={22} />
                  <span className="truncate">{p.name}</span>
                </span>
              </td>
              <td className="w-[35%] py-2 pr-4">
                <span className="flex items-center gap-2">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-chart-track">
                    <span className={cn("block h-full rounded-full", over ? "bg-warning" : "bg-chart")} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
                  </span>
                  <span className="w-10 text-right text-xs text-muted">{p.capacityMin ? `${Math.round(ratio * 100)}%` : "–"}</span>
                  {over && <AlertTriangle className="size-3.5 text-warning" aria-label="Over capacity" />}
                </span>
              </td>
              <td className="py-2 text-right">{formatMinutes(p.trackedMin)}</td>
              <td className="py-2 text-right">{p.completed}</td>
              <td className="py-2 text-right">
                {p.overdueNow ? (
                  <span className="inline-flex items-center gap-1">
                    <AlertTriangle className="size-3.5 text-critical" aria-hidden />
                    {p.overdueNow}
                  </span>
                ) : (
                  <span className="text-muted">0</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Estimate (soft shade) vs tracked (full shade) per task: one hue, two steps. */
export function EstimateBars({ estimates }: { estimates: ReportDTO["estimates"] }) {
  if (!estimates.tasks.length) {
    return <p className="py-8 text-center text-sm text-muted">No finished tasks with both an estimate and tracked time yet.</p>;
  }
  const max = Math.max(...estimates.tasks.flatMap((t) => [t.estimateMin, t.trackedMin]));
  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-3 rounded-sm bg-chart-soft" aria-hidden /> Estimate
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-3 rounded-sm bg-chart" aria-hidden /> Tracked
        </span>
      </div>
      <ul className="space-y-3">
        {estimates.tasks.map((t) => {
          const diff = (t.trackedMin - t.estimateMin) / t.estimateMin;
          return (
            <li key={t.taskId} className="text-sm">
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="truncate">{t.title}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted">
                  {formatMinutes(t.trackedMin)} of {formatMinutes(t.estimateMin)} ·{" "}
                  <span className={cn("font-medium", Math.abs(diff) < 0.1 ? "text-good" : "text-foreground")}>
                    {Math.abs(diff) < 0.1 ? "on target" : `${diff > 0 ? "+" : "−"}${Math.round(Math.abs(diff) * 100)}%`}
                  </span>
                </span>
              </div>
              <div className="space-y-0.5">
                <div className="h-2 rounded-r bg-chart-soft" style={{ width: `${(t.estimateMin / max) * 100}%` }} />
                <div className="h-2 rounded-r bg-chart" style={{ width: `${(t.trackedMin / max) * 100}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function EstimateTable({ estimates }: { estimates: ReportDTO["estimates"] }) {
  return (
    <DataTable
      head={["Task", "Estimate", "Tracked", "Difference"]}
      rows={estimates.tasks.map((t) => [
        t.title,
        formatMinutes(t.estimateMin),
        formatMinutes(t.trackedMin),
        `${t.trackedMin >= t.estimateMin ? "+" : "−"}${Math.round((Math.abs(t.trackedMin - t.estimateMin) / t.estimateMin) * 100)}%`,
      ])}
    />
  );
}
