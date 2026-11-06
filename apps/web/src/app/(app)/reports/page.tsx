"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, BarChart3, Download } from "lucide-react";
import { useMe } from "@/lib/auth";
import { downloadTimeCsv, presetRange, RANGE_PRESETS, useReport, type RangePreset, type ReportScope } from "@/lib/reports";
import { useUrlState } from "@/lib/use-url-state";
import { formatMinutes } from "@/lib/quick-add";
import { cn } from "@/lib/cn";
import { Button, EmptyState } from "@/components/ui";
import { ChartCard } from "@/components/reports/chart-card";
import { Meter, StatTile } from "@/components/reports/stat-tile";
import { HoursChart, HoursTable } from "@/components/reports/hours-chart";
import { EstimateBars, EstimateTable, ProjectBars, ProjectTable, TeamTable } from "@/components/reports/breakdowns";

function pctChange(now: number, before: number) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { value: pct, label: `${pct > 0 ? "+" : ""}${pct}% vs previous period` };
}

export default function ReportsPage() {
  const { data: me } = useMe();
  const canSeeTeam = me?.role === "ADMIN" || me?.role === "MANAGER";
  const [preset, setPreset] = useUrlState<RangePreset>("range", "this-week");
  const [scopeParam, setScope] = useUrlState<ReportScope>("scope", "me");
  const scope: ReportScope = canSeeTeam ? scopeParam : "me";
  const { from, to } = useMemo(() => presetRange(preset in RANGE_PRESETS ? preset : "this-week"), [preset]);
  const { data: report, isLoading, isFetching, isPlaceholderData, error } = useReport(from, to, scope);
  const [exporting, setExporting] = useState(false);

  const t = report?.totals;
  const utilization = t && t.capacityMin ? t.trackedMin / t.capacityMin : null;
  const ratio = report?.estimates.ratio ?? null;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">Reports</h1>
        <select value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)} className="h-8 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Date range">
          {Object.entries(RANGE_PRESETS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {canSeeTeam && (
          <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
            {(["me", "team"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setScope(s)}
                className={cn("h-7 rounded-md px-2.5 text-sm transition-colors", scope === s ? "bg-foreground/[0.07] font-medium" : "text-muted hover:text-foreground")}
              >
                {s === "me" ? "Me" : "Team"}
              </button>
            ))}
          </div>
        )}
        <span className="text-sm text-muted">
          {format(from, "MMM d")} – {format(new Date(to.getTime() - 1), "MMM d, yyyy")}
        </span>
        <Button
          variant="outline"
          className="ml-auto h-8"
          disabled={exporting}
          onClick={async () => {
            setExporting(true);
            try {
              await downloadTimeCsv(from, to, scope);
            } finally {
              setExporting(false);
            }
          }}
        >
          <Download className="size-4" /> Export CSV
        </Button>
      </div>

      {error && <p className="mb-4 text-sm text-danger">{error.message}</p>}
      {isLoading || !report || !t ? (
        <div className="grid gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-foreground/[0.04]" />
          ))}
        </div>
      ) : (
        <div className={cn("space-y-4 transition-opacity", isFetching && isPlaceholderData && "opacity-60")}>
          {/* Headline + KPIs */}
          <div className="grid gap-4 lg:grid-cols-[1.3fr_repeat(3,1fr)]">
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-sm text-muted">{scope === "team" ? "Team time tracked" : "Time tracked"}</p>
              <p className="mt-1 text-5xl font-semibold tracking-tight">{formatMinutes(t.trackedMin)}</p>
              <p className="mt-2 text-sm text-muted">
                {formatMinutes(t.plannedMin)} planned on the calendar
                {pctChange(t.trackedMin, report.previous.trackedMin) && <> · {pctChange(t.trackedMin, report.previous.trackedMin)!.label}</>}
              </p>
            </div>
            <StatTile label="Tasks completed" value={t.completed} delta={pctChange(t.completed, report.previous.completed)} upIsGood />
            <StatTile
              label="Overdue now"
              value={
                <span className="inline-flex items-center gap-2">
                  {t.overdueNow > 0 && <AlertTriangle className="size-5 text-critical" aria-hidden />}
                  {t.overdueNow}
                </span>
              }
              hint={t.overdueNow ? "Open tasks past their due date" : "Nothing overdue"}
            />
            <StatTile
              label="Utilization"
              value={utilization === null ? "–" : `${Math.round(utilization * 100)}%`}
              hint={t.capacityMin ? `of ${formatMinutes(t.capacityMin)} working hours so far` : "No working days in range yet"}
            >
              {utilization !== null && <Meter ratio={utilization} label="Utilization" />}
            </StatTile>
          </div>

          {t.trackedMin === 0 && t.completed === 0 && t.plannedMin === 0 ? (
            <EmptyState icon={<BarChart3 className="size-8" />} title="Nothing to report for this period">
              Track time, schedule blocks, and complete tasks, and they&apos;ll show up here.
            </EmptyState>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                <ChartCard title="Hours tracked per day" subtitle={`Times in ${report.range.timezone.replace(/_/g, " ")}`} chart={<HoursChart byDay={report.byDay} />} table={<HoursTable byDay={report.byDay} />} />
                <ChartCard title="Time by project" chart={<ProjectBars projects={report.byProject} />} table={<ProjectTable projects={report.byProject} />} />
              </div>

              {scope === "team" && report.byPerson.length > 0 && (
                <ChartCard title="Team" subtitle="Tracked time against each person's working hours so far in this period" chart={<TeamTable people={report.byPerson} />} />
              )}

              <ChartCard
                title="Estimates vs. actual"
                subtitle={
                  ratio === null
                    ? "Finished tasks that had an estimate and tracked time"
                    : Math.abs(ratio - 1) < 0.1
                      ? "Finished tasks took about as long as estimated"
                      : `Finished tasks took ${ratio.toFixed(1)}× their estimates overall`
                }
                chart={<EstimateBars estimates={report.estimates} />}
                table={report.estimates.tasks.length ? <EstimateTable estimates={report.estimates} /> : undefined}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
