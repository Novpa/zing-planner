"use client";

import { useEffect, useId, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useCalendarPrefs, type CalendarDensity, type CalendarEventStyle } from "@/lib/calendar-prefs";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";

function Segmented<T extends string>({ legend, value, options, onChange }: { legend: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-muted">{legend}</legend>
      <div className="grid grid-flow-col gap-1 rounded-lg border border-border p-0.5">
        {options.map((o) => (
          <label key={o.value} className="cursor-pointer">
            <input type="radio" name={name} className="peer sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="block rounded-md px-2.5 py-1.5 text-center text-sm text-muted transition-colors peer-checked:bg-foreground/[0.08] peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-accent">
              {o.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Calendar look on this device: block size and style. Applies to Calendar and the Today timeline. */
export function ViewOptions({ className }: { className?: string }) {
  const [prefs, update] = useCalendarPrefs();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={cn("relative", className)}>
      <Button variant="outline" className="h-8 px-2.5" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal className="size-4" /> <span className="max-sm:sr-only">View</span>
      </Button>
      {open && (
        <div id={panelId} className="absolute right-0 top-full z-30 mt-2 w-72 space-y-4 rounded-xl border border-border bg-surface p-4 shadow-xl">
          <Segmented<CalendarDensity>
            legend="Block size"
            value={prefs.density}
            onChange={(density) => update({ density, zoom: undefined })}
            options={[
              { value: "compact", label: "Compact" },
              { value: "comfortable", label: "Comfortable" },
              { value: "spacious", label: "Large" },
            ]}
          />
          <Segmented<CalendarEventStyle>
            legend="Block style"
            value={prefs.eventStyle}
            onChange={(eventStyle) => update({ eventStyle })}
            options={[
              { value: "tinted", label: "Tinted" },
              { value: "solid", label: "Solid" },
              { value: "outline", label: "Outline" },
            ]}
          />
          <p className="text-xs text-muted">Saved on this device. Colors of individual blocks are set by clicking a block.</p>
        </div>
      )}
    </div>
  );
}
