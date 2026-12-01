"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { NotificationDTO } from "@orbit/shared";
import { useNotifications } from "@/lib/notifications";
import { describeNotification } from "./describe";
import { useOpenNotification } from "./notification-bell";

const TOAST_MS = 8000;

/** Pops up notifications that arrive while the app is open (not the backlog on first load). */
export function NotificationToasts() {
  const { data } = useNotifications();
  const seen = useRef<Set<string> | null>(null);
  const [toasts, setToasts] = useState<NotificationDTO[]>([]);
  const openNotification = useOpenNotification();

  useEffect(() => {
    if (!data) return;
    if (!seen.current) {
      seen.current = new Set(data.notifications.map((n) => n.id));
      return;
    }
    const fresh = data.notifications.filter((n) => !n.readAt && !seen.current!.has(n.id));
    fresh.forEach((n) => seen.current!.add(n.id));
    if (!fresh.length) return;
    setToasts((t) => [...fresh, ...t].slice(0, 3));
  }, [data]);

  const dismiss = (id: string) => setToasts((t) => t.filter((x) => x.id !== id));

  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2 max-md:bottom-[max(5rem,calc(4rem+env(safe-area-inset-bottom)))]" role="status" aria-live="polite">
      {toasts.map((n) => (
        <Toast key={n.id} notification={n} onDismiss={() => dismiss(n.id)} onOpen={() => (openNotification(n), dismiss(n.id))} />
      ))}
    </div>
  );
}

function Toast({ notification, onDismiss, onOpen }: { notification: NotificationDTO; onDismiss: () => void; onOpen: () => void }) {
  const { icon: Icon, text } = describeNotification(notification);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    const timer = setTimeout(() => dismissRef.current(), TOAST_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="animate-slide-in flex items-start gap-3 rounded-xl border border-border bg-surface p-3 shadow-xl">
      <Icon className="mt-0.5 size-4 shrink-0 text-accent" />
      <button className="min-w-0 flex-1 text-left text-sm leading-snug" onClick={onOpen}>
        {text}
      </button>
      <button onClick={onDismiss} className="text-muted hover:text-foreground" aria-label="Dismiss">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
