"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChoiceColor } from "@orbit/shared";
import { cn } from "@/lib/cn";

/**
 * A panel pinned under an element, drawn above everything (the grid scrolls and would clip a normal
 * pop-up). Closes on Escape, a click outside, or the page scrolling.
 */
export function Floating({
  anchor,
  onClose,
  children,
  className,
  width,
}: {
  anchor: HTMLElement | DOMRect | null;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!anchor) return;
    const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
    const panel = ref.current?.getBoundingClientRect();
    const w = panel?.width ?? width ?? 260;
    const h = panel?.height ?? 300;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
    const below = rect.bottom + 4;
    const top = below + h > window.innerHeight - 8 && rect.top - h - 4 > 8 ? rect.top - h - 4 : below;
    setPos({ top, left });
  }, [anchor, width]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      if (anchor instanceof HTMLElement && anchor.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onScroll = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, onClose]);

  if (!anchor) return null;
  return createPortal(
    <div
      ref={ref}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width }}
      className={cn("fixed z-50 max-h-[min(70vh,480px)] overflow-y-auto rounded-xl border border-border bg-surface p-1 text-sm shadow-xl", className)}
    >
      {children}
    </div>,
    document.body,
  );
}

const CHOICE_STYLES: Record<ChoiceColor, string> = {
  gray: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300",
  red: "bg-red-500/15 text-red-700 dark:text-red-300",
  orange: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  yellow: "bg-yellow-500/20 text-yellow-800 dark:text-yellow-200",
  green: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  teal: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
  blue: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  purple: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  pink: "bg-pink-500/15 text-pink-700 dark:text-pink-300",
};
export const CHOICE_DOT: Record<ChoiceColor, string> = {
  gray: "bg-zinc-400",
  red: "bg-red-500",
  orange: "bg-orange-500",
  yellow: "bg-yellow-400",
  green: "bg-emerald-500",
  teal: "bg-teal-500",
  blue: "bg-sky-500",
  purple: "bg-violet-500",
  pink: "bg-pink-500",
};

/** A select option or tag. */
export function Chip({ label, color, className }: { label: string; color: ChoiceColor | string | null; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-md px-1.5 py-0.5 text-xs font-medium",
        CHOICE_STYLES[(color as ChoiceColor) ?? "gray"] ?? CHOICE_STYLES.gray,
        className,
      )}
    >
      {label}
    </span>
  );
}
