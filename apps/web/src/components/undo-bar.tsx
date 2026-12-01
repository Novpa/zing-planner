"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { onUndoMessage, type UndoMessage } from "@/lib/undo";

const SHOW_MS = 7000;

/** Shows the latest undoable action for a few seconds. */
export function UndoBar() {
  const [message, setMessage] = useState<UndoMessage | null>(null);
  useEffect(() => onUndoMessage(setMessage), []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [message]);

  if (!message) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-foreground px-4 py-2.5 text-sm text-background shadow-xl max-md:bottom-[max(5rem,calc(4rem+env(safe-area-inset-bottom)))]">
      <span className="truncate">{message.text}</span>
      <button
        onClick={() => {
          message.onUndo();
          setMessage(null);
        }}
        className="shrink-0 font-semibold text-accent underline-offset-2 hover:underline"
      >
        Undo
      </button>
      <button onClick={() => setMessage(null)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss">
        <X className="size-4" />
      </button>
    </div>
  );
}
