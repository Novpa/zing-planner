"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import { onToast, type ToastMessage } from "@/lib/toast";
import { cn } from "@/lib/cn";

const SHOW_MS = { success: 4000, info: 5000, error: 7000 };
const MAX = 4;

/** Success / error / info messages, top right (top centre on phones), above dialogs. */
export function Toaster() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  useEffect(
    () =>
      onToast((t) =>
        // The same message twice in a row (e.g. a burst of failed saves) shows once.
        setToasts((all) => [t, ...all.filter((x) => !(x.kind === t.kind && x.text === t.text))].slice(0, MAX)),
      ),
    [],
  );
  const dismiss = (id: number) => setToasts((all) => all.filter((t) => t.id !== id));

  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed right-4 top-4 z-[80] flex w-80 flex-col gap-2 max-sm:left-1/2 max-sm:right-auto max-sm:top-[max(0.75rem,env(safe-area-inset-top))] max-sm:w-[calc(100vw-2rem)] max-sm:-translate-x-1/2">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
      ))}
    </div>
  );
}

function Toast({ toast, onDismiss }: { toast: ToastMessage; onDismiss: () => void }) {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => dismissRef.current(), SHOW_MS[toast.kind]);
    return () => clearTimeout(timer);
  }, [paused, toast.kind]);

  const Icon = toast.kind === "success" ? CheckCircle2 : toast.kind === "error" ? XCircle : Info;
  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      aria-live={toast.kind === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="animate-slide-in pointer-events-auto flex items-start gap-2.5 rounded-xl border border-border bg-surface p-3 shadow-xl"
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", toast.kind === "success" ? "text-emerald-600 dark:text-emerald-400" : toast.kind === "error" ? "text-danger" : "text-accent")} />
      <p className="min-w-0 flex-1 text-sm leading-snug">{toast.text}</p>
      <button onClick={onDismiss} className="text-muted hover:text-foreground" aria-label="Dismiss">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
