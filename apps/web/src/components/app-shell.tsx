"use client";

import { Suspense, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, CalendarDays, CheckSquare, LogOut, MessageSquare, Orbit, Plus, Settings, Sun, Timer, Users } from "lucide-react";
import type { Role } from "@orbit/shared";
import { useLogout, useMe, useUpdateMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { Avatar } from "./ui";
import { QuickAddProvider, useQuickAdd } from "./tasks/quick-add";
import { TaskDrawer } from "./tasks/task-drawer";
import { TimerPill, TimerWidget } from "./time/timer-widget";
import { NotificationBell } from "./notifications/notification-bell";
import { NotificationToasts } from "./notifications/notification-toasts";
import { RealtimeProvider } from "./realtime-provider";
import { useChannels } from "@/lib/chat";

/** New accounts start on UTC; adopt the browser's time zone once so reminders land at the right local time. */
function useAutoTimezone() {
  const { data: me } = useMe();
  const update = useUpdateMe();
  const done = useRef(false);
  useEffect(() => {
    if (!me || done.current) return;
    done.current = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (me.timezone === "UTC" && tz && tz !== "UTC") update.mutate({ timezone: tz });
  }, [me, update]);
}

const NAV: { href: string; label: string; icon: typeof Sun; roles?: Role[] }[] = [
  { href: "/", label: "Today", icon: Sun },
  { href: "/tasks", label: "Tasks", icon: CheckSquare },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/time", label: "Time", icon: Timer },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/team", label: "Team", icon: Users, roles: ["ADMIN", "MANAGER"] },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <QuickAddProvider>
      <Shell>{children}</Shell>
    </QuickAddProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { openQuickAdd } = useQuickAdd();
  useAutoTimezone();
  const pathname = usePathname();
  const { data: me } = useMe();
  const logout = useLogout();
  const { data: channels } = useChannels();
  const chatUnread = channels?.reduce((n, c) => n + c.unreadCount, 0) ?? 0;

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r border-border bg-surface px-3 py-4 max-md:hidden">
        <div className="mb-6 flex items-center gap-2 px-2 font-semibold">
          <Orbit className="size-5 text-accent" /> Orbit
          <span className="ml-auto">
            <Suspense>
              <NotificationBell />
            </Suspense>
          </span>
        </div>
        <button
          onClick={openQuickAdd}
          className="mb-2 flex h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-sm text-muted transition-colors hover:border-accent hover:text-foreground"
        >
          <Plus className="size-4" /> New task
          <kbd className="ml-auto rounded border border-border px-1.5 text-[11px]">N</kbd>
        </button>
        <Suspense>
          <TimerWidget />
        </Suspense>
        <nav className="flex-1 space-y-0.5">
          {NAV.filter((n) => !n.roles || (me && n.roles.includes(me.role))).map(({ href, label, icon: Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors",
                  active ? "bg-accent/10 font-medium text-accent" : "text-muted hover:bg-foreground/5 hover:text-foreground",
                )}
              >
                <Icon className="size-4" /> {label}
                {href === "/chat" && chatUnread > 0 && (
                  <span className="ml-auto min-w-5 rounded-full bg-accent px-1.5 text-center text-[11px] font-semibold leading-5 text-accent-foreground">
                    {chatUnread > 99 ? "99+" : chatUnread}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        {me && (
          <div className="flex items-center gap-2 border-t border-border px-1 pt-3">
            <Avatar name={me.name} color={me.avatarColor} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{me.name}</p>
              <p className="text-xs capitalize text-muted">{me.role.toLowerCase()}</p>
            </div>
            <Link href="/settings" className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Settings">
              <Settings className="size-4" />
            </Link>
            <button onClick={() => logout.mutate()} className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Sign out">
              <LogOut className="size-4" />
            </button>
          </div>
        )}
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-8">
        <Suspense>{children}</Suspense>
      </main>
      <Suspense>
        <TaskDrawer />
      </Suspense>
      {me && <RealtimeProvider userId={me.id} />}
      <TimerPill />
      <Suspense>
        <NotificationToasts />
      </Suspense>
    </div>
  );
}
