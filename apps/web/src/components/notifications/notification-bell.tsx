"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";
import { Bell, BellOff, CheckCheck } from "lucide-react";
import type { NotificationDTO } from "@orbit/shared";
import { useMarkAllRead, useMarkRead, useNotifications } from "@/lib/notifications";
import { cn } from "@/lib/cn";
import { useOpenTask } from "@/components/tasks/use-open-task";
import { describeNotification } from "./describe";

/** Opening a notification: mark it read, then go to its task or page. */
export function useOpenNotification() {
  const markRead = useMarkRead();
  const router = useRouter();
  const { openTask } = useOpenTask();
  return (n: NotificationDTO) => {
    if (!n.readAt) markRead.mutate(n.id);
    const { taskId, href } = describeNotification(n);
    if (taskId) openTask(taskId);
    else if (href) router.push(href);
  };
}

export function NotificationBell({ align = "left" }: { align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useNotifications();
  const markAll = useMarkAllRead();
  const openNotification = useOpenNotification();
  const unread = data?.unreadCount ?? 0;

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
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-md p-1.5 text-muted transition-colors hover:bg-foreground/5 hover:text-foreground max-md:p-2.5"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className={cn(
            "absolute top-full z-50 mt-2 w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-border bg-surface shadow-2xl",
            align === "left" ? "left-0" : "-right-2",
          )}
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <h2 className="text-sm font-medium">Notifications</h2>
            {unread > 0 && (
              <button onClick={() => markAll.mutate()} className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {!data?.notifications.length && (
              <li className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted">
                <BellOff className="size-6" /> You&apos;re all caught up
              </li>
            )}
            {data?.notifications.map((n) => {
              const { icon: Icon, text } = describeNotification(n);
              return (
                <li key={n.id}>
                  <button
                    onClick={() => {
                      openNotification(n);
                      setOpen(false);
                    }}
                    className={cn("flex w-full gap-3 px-3 py-2.5 text-left transition-colors hover:bg-foreground/[0.04]", !n.readAt && "bg-accent/[0.06]")}
                  >
                    <Icon className={cn("mt-0.5 size-4 shrink-0", n.readAt ? "text-muted" : "text-accent")} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm leading-snug">{text}</span>
                      <span className="text-xs text-muted">{formatDistanceToNowStrict(new Date(n.createdAt), { addSuffix: true })}</span>
                    </span>
                    {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
