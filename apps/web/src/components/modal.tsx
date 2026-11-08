"use client";

import { useId, useRef } from "react";
import { X } from "lucide-react";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { cn } from "@/lib/cn";

/** Accessible modal: labelled dialog, focus trap, Escape and backdrop to close. `side="left"` slides in as a drawer. */
export function Modal({
  title,
  onClose,
  children,
  side,
  bare,
  hideTitle,
  className,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  side?: "left";
  /** No visible header (title kept for screen readers); the content brings its own close affordance (Esc). */
  bare?: boolean;
  hideTitle?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(ref, onClose);

  return (
    <div className={cn("fixed inset-0 z-50 flex bg-black/40", side ? "justify-start" : "items-start justify-center px-4 pt-[12vh]")} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "flex flex-col bg-surface shadow-2xl outline-none",
          side ? "animate-slide-in-left h-full w-[min(20rem,86vw)] border-r border-border" : "w-full max-w-lg rounded-xl border border-border",
          className,
        )}
      >
        {bare ? (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        ) : (
          <div className={cn("flex items-center justify-between gap-3 px-4", side ? "h-14 border-b border-border" : "pt-4")}>
            <h2 id={titleId} className={cn("font-semibold", hideTitle && "sr-only")}>
              {title}
            </h2>
            <button onClick={onClose} className="-mr-1 rounded-md p-2 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Close">
              <X className="size-5" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
