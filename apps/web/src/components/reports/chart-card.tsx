"use client";

import { useState } from "react";
import { BarChart3, Table2 } from "lucide-react";
import { cn } from "@/lib/cn";

/** A titled card that can flip between its chart and an accessible table of the same numbers. */
export function ChartCard({
  title,
  subtitle,
  chart,
  table,
  className,
}: {
  title: string;
  subtitle?: React.ReactNode;
  chart: React.ReactNode;
  table?: React.ReactNode;
  className?: string;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <section className={cn("rounded-xl border border-border bg-surface p-4", className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {table && (
          <button
            onClick={() => setView((v) => (v === "chart" ? "table" : "chart"))}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted hover:bg-foreground/5 hover:text-foreground"
            aria-label={view === "chart" ? `Show ${title} as a table` : `Show ${title} as a chart`}
          >
            {view === "chart" ? <Table2 className="size-3.5" /> : <BarChart3 className="size-3.5" />}
            {view === "chart" ? "Table" : "Chart"}
          </button>
        )}
      </div>
      {view === "chart" || !table ? chart : <div className="max-h-80 overflow-auto">{table}</div>}
    </section>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-xs text-muted">
          {head.map((h, i) => (
            <th key={h} className={cn("py-1.5 font-medium", i > 0 && "text-right")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-border last:border-0">
            {r.map((c, j) => (
              <td key={j} className={cn("py-1.5", j > 0 && "text-right")}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
