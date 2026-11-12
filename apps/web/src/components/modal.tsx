"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { cn } from "@/lib/cn";

/**
 * Accessible modal: labelled dialog, focus trap, Escape and backdrop to close. `side="left"` slides in as a drawer.
 * Rendered in a portal on <body>, above every other floating layer, so no ancestor (a transformed drag item,
 * a scrolling sidebar, an animating drawer) can clip, shift or see through it.
 */
interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  side?: "left";
  /** No visible header (title kept for screen readers); the content brings its own close affordance (Esc). */
  bare?: boolean;
  hideTitle?: boolean;
  className?: string;
}

export function Modal(props: ModalProps) {
  // Portals need the DOM; on the server (and the first client render) there is nothing to render into yet.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(<ModalLayer {...props} />, document.body);
}

/** Separate component so the focus trap's effect runs with the dialog element already in the DOM. */
function ModalLayer({ title, onClose, children, side, bare, hideTitle, className }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pressedBackdrop = useRef(false);
  const titleId = useId();
  useFocusTrap(ref, onClose);

  return (
    <div
      className={cn("fixed inset-0 z-[70] flex bg-black/40", side ? "justify-start" : "items-start justify-center px-4 pt-[12vh]")}
      // Plain-CSS fallbacks so the dim layer never depends on theme classes being generated.
      style={{ backgroundColor: "rgba(0, 0, 0, 0.45)" }}
      // Close on a full click that both started and ended on the backdrop. Closing on mousedown would unmount
      // the backdrop before the browser's `click` fires, so that click would land on whatever is behind it.
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose();
        pressedBackdrop.current = false;
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "flex flex-col bg-surface shadow-2xl outline-none",
          side ? "animate-slide-in-left h-full w-[min(20rem,86vw)] border-r border-border" : "max-h-[calc(100dvh-14vh)] w-full max-w-lg overflow-y-auto rounded-xl border border-border",
          className,
        )}
        style={{ backgroundColor: "var(--surface, #ffffff)", color: "var(--foreground, #18181b)" }}
      >
        {bare ? (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        ) : (
          <div className={cn("flex items-center justify-between gap-3 px-4", side ? "h-14 shrink-0 border-b border-border" : "pt-4")}>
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
