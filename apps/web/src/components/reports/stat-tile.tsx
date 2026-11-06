import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * label · value · optional delta vs the previous period.
 * `upIsGood` colors the delta; leave it undefined when "more" isn't inherently better (e.g. hours worked).
 */
export function StatTile({
  label,
  value,
  hint,
  delta,
  upIsGood,
  children,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  delta?: { value: number; label: string } | null;
  upIsGood?: boolean;
  children?: React.ReactNode;
}) {
  const dir = !delta || delta.value === 0 ? 0 : delta.value > 0 ? 1 : -1;
  const tone = dir === 0 || upIsGood === undefined ? "text-muted" : (dir > 0) === upIsGood ? "text-good" : "text-critical";
  const Arrow = dir > 0 ? ArrowUpRight : dir < 0 ? ArrowDownRight : Minus;
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      {delta && (
        <p className={cn("mt-1 inline-flex items-center gap-0.5 text-xs", tone)}>
          <Arrow className="size-3.5" aria-hidden />
          {delta.label}
        </p>
      )}
      {children}
    </div>
  );
}

/** Ratio against a limit: fill carries severity, the track is a lighter step of the same ramp. */
export function Meter({ ratio, label }: { ratio: number; label: string }) {
  const over = ratio > 1.1;
  return (
    <div className="mt-2">
      <div className="h-1.5 overflow-hidden rounded-full bg-chart-track" role="meter" aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={cn("h-full rounded-full", over ? "bg-warning" : "bg-chart")} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
    </div>
  );
}
