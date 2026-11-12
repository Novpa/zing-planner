"use client";

import { useId, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/cn";
import { Input } from "@/components/ui";

export const ITEM_COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#84cc16", "#f59e0b", "#f97316", "#ef4444", "#ec4899", "#8b5cf6", "#14b8a6", "#64748b"];

/** A handful of friendly picks; anything else can be typed in. */
const EMOJIS = [
  "🚀", "🎯", "✨", "🔥", "💡", "🎨", "📣", "📈", "🛠", "🧪", "🧭", "🏁",
  "📁", "📋", "📝", "📚", "🗂", "🧩", "🎁", "🎉", "💬", "📅", "🧠", "🪴",
  "🏠", "🏢", "🛒", "💸", "🤝", "🌍", "🎬", "🎵", "⚽", "🍕", "☕", "🐙",
];

export function EmojiPicker({ value, onChange, label = "Icon" }: { value: string; onChange: (emoji: string) => void; label?: string }) {
  const [custom, setCustom] = useState("");
  const id = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-labelledby={id}>
        <span id={id} className="sr-only">
          {label}
        </span>
        {EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            role="radio"
            aria-checked={value === e}
            aria-label={e}
            onClick={() => onChange(e)}
            className={cn("grid size-9 place-items-center rounded-lg text-lg hover:bg-foreground/5", value === e && "bg-accent/15 ring-2 ring-accent")}
          >
            {e}
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Input
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            const first = [...new Intl.Segmenter().segment(e.target.value.trim())][0]?.segment;
            if (first) onChange(first);
          }}
          placeholder="…or type any emoji"
          className="h-8 max-w-44"
          aria-label="Custom emoji"
        />
        <span className="text-xl" aria-hidden>
          {value}
        </span>
      </div>
    </fieldset>
  );
}

export function ColorPicker({ value, onChange, allowNone }: { value: string | null; onChange: (color: string | null) => void; allowNone?: boolean }) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Color</legend>
      <div className="flex flex-wrap gap-2">
        {allowNone && (
          <label className="cursor-pointer">
            <input type="radio" name={name} className="peer sr-only" checked={value === null} onChange={() => onChange(null)} />
            <span className="grid size-7 place-items-center rounded-full border border-dashed border-border text-[10px] text-muted peer-checked:ring-2 peer-checked:ring-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
              none
            </span>
          </label>
        )}
        {ITEM_COLORS.map((c) => (
          <label key={c} className="cursor-pointer" title={c}>
            <input type="radio" name={name} className="peer sr-only" checked={value === c} onChange={() => onChange(c)} aria-label={`Color ${c}`} />
            <span
              className="grid size-7 place-items-center rounded-full text-white peer-checked:ring-2 peer-checked:ring-offset-2 peer-checked:ring-offset-surface peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2"
              style={{ background: c, ["--tw-ring-color" as string]: c }}
            >
              {value === c && <Check className="size-3.5" strokeWidth={3} />}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Emoji if the item has one, otherwise a colored dot. */
export function ItemIcon({ emoji, color, size = "md" }: { emoji: string | null; color: string | null; size?: "sm" | "md" | "lg" }) {
  if (emoji) return <span className={cn("shrink-0 leading-none", size === "sm" ? "text-sm" : size === "lg" ? "text-3xl" : "text-base")}>{emoji}</span>;
  return <span className={cn("shrink-0 rounded-full", size === "sm" ? "size-2.5" : size === "lg" ? "size-6" : "size-3")} style={{ background: color ?? "#64748b" }} />;
}

export function ProgressRing({ value, size = 18, stroke = 2.5, color, className }: { value: number | null; size?: number; stroke?: number; color?: string; className?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value ?? 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cn("shrink-0 -rotate-90", className)} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={stroke} className="text-foreground/10" />
      {value !== null && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color ?? "var(--accent)"}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          className="transition-[stroke-dashoffset] duration-500"
        />
      )}
    </svg>
  );
}
