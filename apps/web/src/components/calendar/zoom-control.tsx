"use client";

import { Minus, Plus } from "lucide-react";
import { ZOOM_STEPS, useCalendarPrefs, zoomStep } from "@/lib/calendar-prefs";

/** −/+ for how tall an hour is. ⌘/Ctrl + scroll and trackpad pinch over the calendar do the same. */
export function ZoomControl() {
  const [prefs, update] = useCalendarPrefs();
  const step = zoomStep(prefs);
  const set = (next: number) => update({ zoom: Math.min(ZOOM_STEPS.length - 1, Math.max(0, next)) });
  return (
    <div className="inline-flex shrink-0 items-center rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Zoom">
      <button onClick={() => set(step - 1)} disabled={step === 0} className="grid size-7 place-items-center rounded-md text-muted hover:bg-foreground/5 hover:text-foreground disabled:opacity-40" aria-label="Zoom out" title="Zoom out (⌘/Ctrl + scroll)">
        <Minus className="size-3.5" />
      </button>
      <span className="w-9 text-center text-xs tabular-nums text-muted" aria-live="polite">
        {Math.round((ZOOM_STEPS[step] / ZOOM_STEPS[2]) * 100)}%
      </span>
      <button onClick={() => set(step + 1)} disabled={step === ZOOM_STEPS.length - 1} className="grid size-7 place-items-center rounded-md text-muted hover:bg-foreground/5 hover:text-foreground disabled:opacity-40" aria-label="Zoom in" title="Zoom in (⌘/Ctrl + scroll)">
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}
