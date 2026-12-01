"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Keyboard, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sparkles } from "lucide-react";
import { APP_NAME, ASSISTANT_NAME } from "@orbit/shared";
import { AppLogo } from "./brand";
import { useLogout, useMe, useUpdateMe } from "@/lib/auth";
import { useChannels } from "@/lib/chat";
import { useCompany, useFeature } from "@/lib/company";
import { isActive, NAV, navFor } from "@/lib/nav";
import { cn } from "@/lib/cn";
import { Avatar } from "./ui";
import { Modal } from "./modal";
import { QuickAddProvider, useQuickAdd } from "./tasks/quick-add";
import { TaskDrawer } from "./tasks/task-drawer";
import { TimerPill, TimerWidget } from "./time/timer-widget";
import { NotificationBell } from "./notifications/notification-bell";
import { NotificationToasts } from "./notifications/notification-toasts";
import { UndoBar } from "./undo-bar";
import { RealtimeProvider } from "./realtime-provider";
import { IncomingCalls } from "./calls/incoming-call";
import { SpaceTree } from "./spaces/space-tree";
import { useKeepPushRegistered } from "@/lib/push";
import { useServiceWorker } from "@/lib/pwa";
import { InstallBanner } from "./install-banner";
import { clampSidebar, SIDEBAR_COLLAPSED, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useSidebarCollapsed, useSidebarWidth } from "@/lib/sidebar-width";
import { AssistantProvider, useAssistant } from "./assistant/assistant-panel";
import { CommandPaletteProvider, useCommandPalette } from "./command-palette";
import { ShortcutsProvider, useModKey, useShortcuts } from "./shortcuts";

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

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <QuickAddProvider>
      <Suspense>
        <AssistantProvider>
          <ShortcutsProvider>
            <CommandPaletteProvider>
              <Shell>{children}</Shell>
            </CommandPaletteProvider>
          </ShortcutsProvider>
        </AssistantProvider>
      </Suspense>
    </QuickAddProvider>
  );
}

/**
 * Everything in the sidebar. Rendered in the desktop sidebar and inside the mobile menu,
 * so the two can never drift apart. `mobile` makes touch targets bigger and hides keyboard hints;
 * `collapsed` shows icons only (names stay as tooltips and for screen readers).
 */
function NavContent({ mobile, collapsed, onNavigate }: { mobile?: boolean; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data: me } = useMe();
  const logout = useLogout();
  const { openQuickAdd } = useQuickAdd();
  const { openPalette } = useCommandPalette();
  const { openHelp } = useShortcuts();
  const assistant = useAssistant();
  const { data: channels } = useChannels();
  const chatUnread = channels?.reduce((n, c) => n + c.unreadCount, 0) ?? 0;
  const mod = useModKey();
  const timeOn = useFeature("time");
  const row = cn(
    "flex items-center gap-2.5 rounded-lg text-sm transition-colors",
    collapsed ? "mx-auto size-10 justify-center" : "px-2.5",
    mobile ? "min-h-11" : !collapsed && "py-1.5",
  );
  /** A row's words: hidden when collapsed (still read out, and shown as the tooltip). */
  const text = (label: React.ReactNode) => <span className={collapsed ? "sr-only" : undefined}>{label}</span>;
  const keys = !mobile && !collapsed;
  const act = (fn: () => void) => () => {
    onNavigate?.();
    fn();
  };

  return (
    <>
      <div className="space-y-1.5">
        <button
          onClick={act(openQuickAdd)}
          title={collapsed ? "New task (N)" : undefined}
          className={cn(row, !collapsed && "w-full", "border border-border text-muted hover:border-accent hover:text-foreground", !mobile && !collapsed && "h-9")}
        >
          <Plus className="size-4" /> {text("New task")}
          {keys && <kbd className="ml-auto rounded border border-border px-1.5 text-[11px]">N</kbd>}
        </button>
        {!mobile && (
          <button
            onClick={openPalette}
            title={collapsed ? `Search (${mod}K)` : undefined}
            className={cn(row, !collapsed && "h-9 w-full", "text-muted hover:bg-foreground/5 hover:text-foreground")}
          >
            <Search className="size-4" /> {text("Search")}
            {keys && <kbd className="ml-auto rounded border border-border px-1.5 text-[11px]">{mod}K</kbd>}
          </button>
        )}
        {assistant.enabled && (
          <button
            onClick={act(assistant.toggle)}
            title={collapsed ? `Ask ${ASSISTANT_NAME} (${mod}J)` : undefined}
            className={cn(row, !collapsed && "w-full", "text-muted hover:bg-accent/10 hover:text-accent", !mobile && !collapsed && "h-9")}
          >
            <Sparkles className="size-4" /> {text(`Ask ${ASSISTANT_NAME}`)}
            {keys && <kbd className="ml-auto rounded border border-border px-1.5 text-[11px]">{mod}J</kbd>}
          </button>
        )}
      </div>
      {/* Collapsed, a running timer shows as the floating pill instead (see Shell). */}
      {timeOn && !collapsed && (
        <div className="my-3">
          <Suspense>
            <TimerWidget />
          </Suspense>
        </div>
      )}

      <nav aria-label="Main" className={cn("-mx-1 min-h-0 flex-1 overflow-y-auto px-1", collapsed && "mt-3")}>
        <ul className="space-y-0.5">
          {navFor(me)
            .filter((n) => n.inMenu && (collapsed || n.href !== "/spaces")) // Spaces is the tree below (a plain link when collapsed)
            .map(({ href, label, icon: Icon }) => {
              const active = isActive(href, pathname);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    title={collapsed ? label : undefined}
                    className={cn(row, "relative", active ? "bg-accent/10 font-medium text-accent" : "text-muted hover:bg-foreground/5 hover:text-foreground")}
                  >
                    <Icon className="size-4" aria-hidden /> {text(label)}
                    {href === "/chat" && chatUnread > 0 && collapsed && (
                      <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-accent">
                        <span className="sr-only">, {chatUnread} unread</span>
                      </span>
                    )}
                    {href === "/chat" && chatUnread > 0 && !collapsed && (
                      <span className="ml-auto min-w-5 rounded-full bg-accent px-1.5 text-center text-[11px] font-semibold leading-5 text-accent-foreground">
                        <span className="sr-only">, </span>
                        {chatUnread > 99 ? "99+" : chatUnread}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
        </ul>
        {!collapsed && <SpaceTree mobile={mobile} onNavigate={onNavigate} />}
      </nav>

      {!mobile && (
        <button onClick={openHelp} title={collapsed ? "Keyboard shortcuts (?)" : undefined} className={cn(row, !collapsed && "w-full", "mb-2 text-xs text-muted hover:text-foreground")}>
          <Keyboard className="size-3.5" /> {text("Keyboard shortcuts")}
          {keys && <kbd className="ml-auto rounded border border-border px-1.5 text-[11px]">?</kbd>}
        </button>
      )}
      {me && collapsed && (
        <div className="flex flex-col items-center gap-1 border-t border-border pt-3">
          <Link href="/settings" title={`${me.name} · Settings`} aria-label="Settings" aria-current={isActive("/settings", pathname) ? "page" : undefined} className="rounded-full">
            <Avatar name={me.name} color={me.avatarColor} />
          </Link>
          <button onClick={() => logout.mutate()} title="Sign out" className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Sign out">
            <LogOut className="size-4" />
          </button>
        </div>
      )}
      {me && !collapsed && (
        <div className="flex items-center gap-2 border-t border-border px-1 pt-3">
          <Avatar name={me.name} color={me.avatarColor} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{me.name}</p>
            <p className="text-xs capitalize text-muted">{me.role.toLowerCase()}</p>
          </div>
          <Link
            href="/settings"
            onClick={onNavigate}
            aria-current={isActive("/settings", pathname) ? "page" : undefined}
            className={cn("rounded-md text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-2.5" : "p-1.5")}
            aria-label="Settings"
          >
            <Settings className="size-4" />
          </Link>
          <button onClick={() => logout.mutate()} className={cn("rounded-md text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-2.5" : "p-1.5")} aria-label="Sign out">
            <LogOut className="size-4" />
          </button>
        </div>
      )}
    </>
  );
}

/** The company's logo and name at the top of the sidebar (Zing Planner's own mark until it has a logo). */
function CompanyMark({ iconOnly }: { iconOnly?: boolean }) {
  const company = useCompany();
  return (
    <span className="flex min-w-0 items-center gap-2" title={iconOnly ? (company?.name ?? APP_NAME) : undefined}>
      {company?.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- served by the API behind sign-in
        <img src={company.logoUrl} alt="" className="size-6 shrink-0 rounded object-contain" />
      ) : (
        <AppLogo className="size-5 shrink-0 text-accent" />
      )}
      <span className={iconOnly ? "sr-only" : "truncate"}>{company?.name ?? APP_NAME}</span>
    </span>
  );
}

/** Phones and small tablets: a top bar with the menu button, current page, search and notifications. */
function MobileBar() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const { openPalette } = useCommandPalette();
  const { data: channels } = useChannels();
  const chatUnread = channels?.reduce((n, c) => n + c.unreadCount, 0) ?? 0;
  const current = NAV.find((n) => isActive(n.href, pathname));

  // Close the menu whenever the page changes (e.g. back button).
  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-border bg-surface/95 px-2 backdrop-blur md:hidden">
        <button
          onClick={() => setMenuOpen(true)}
          className="relative rounded-lg p-2.5 text-foreground hover:bg-foreground/5"
          aria-label={chatUnread ? `Open menu, ${chatUnread} unread messages` : "Open menu"}
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
        >
          <Menu className="size-5" />
          {chatUnread > 0 && <span className="absolute right-1.5 top-1.5 size-2.5 rounded-full border-2 border-surface bg-accent" aria-hidden />}
        </button>
        <Link href="/" className="flex min-w-0 items-center gap-2 px-1 font-semibold" aria-label={`${APP_NAME}, go to Today`}>
          <AppLogo className="size-5 shrink-0 text-accent" />
          <span className="truncate">{current?.label ?? (pathname.startsWith("/lists/") ? "List" : APP_NAME)}</span>
        </Link>
        <span className="ml-auto" />
        <button onClick={openPalette} className="rounded-lg p-2.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Search and commands">
          <Search className="size-5" />
        </button>
        <Suspense>
          <NotificationBell align="right" />
        </Suspense>
      </header>

      {menuOpen && (
        <Modal title="Menu" side="left" onClose={() => setMenuOpen(false)}>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3">
            <NavContent mobile onNavigate={() => setMenuOpen(false)} />
          </div>
        </Modal>
      )}
    </>
  );
}

/**
 * The sidebar's right edge: drag to resize, double-click to reset, or focus it and use the arrow keys.
 * While dragging, the width is set on the element directly so the whole nav doesn't re-render per pixel.
 */
function SidebarResizer({ aside, width, onResize }: { aside: React.RefObject<HTMLElement | null>; width: number; onResize: (w: number) => void }) {
  const [dragging, setDragging] = useState(false);

  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    let next = width;
    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const move = (ev: PointerEvent) => {
      next = clampSidebar(width + ev.clientX - startX);
      if (aside.current) aside.current.style.width = `${next}px`;
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDragging(false);
      onResize(next);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={start}
      onDoubleClick={() => onResize(SIDEBAR_DEFAULT)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === "ArrowLeft") onResize(width - step);
        else if (e.key === "ArrowRight") onResize(width + step);
        else if (e.key === "Home") onResize(SIDEBAR_MIN);
        else if (e.key === "End") onResize(SIDEBAR_MAX);
        else return;
        e.preventDefault();
      }}
      className="group absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize touch-none outline-none"
    >
      <span
        className={cn(
          "absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors",
          dragging ? "bg-accent" : "bg-transparent group-hover:bg-accent/50 group-focus-visible:bg-accent",
        )}
        aria-hidden
      />
    </div>
  );
}

/** Home-screen shortcuts open plain links; "/?new=task" opens the quick-add box, then tidies the address. */
function useShortcutLinks() {
  const { openQuickAdd } = useQuickAdd();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("new") !== "task") return;
    url.searchParams.delete("new");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    openQuickAdd();
  }, [openQuickAdd]);
}

function Shell({ children }: { children: React.ReactNode }) {
  useAutoTimezone();
  const { data: me } = useMe();
  useKeepPushRegistered(!!me);
  useServiceWorker();
  useShortcutLinks();
  const aside = useRef<HTMLElement>(null);
  const [width, setWidth] = useSidebarWidth();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const mod = useModKey();

  // ⌘\ / Ctrl+\ collapses or expands the sidebar from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setCollapsed(!collapsed);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed, setCollapsed]);
  const toggle = (
    <button
      onClick={() => setCollapsed(!collapsed)}
      className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground"
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      title={`${collapsed ? "Expand" : "Collapse"} sidebar (${mod}\\)`}
    >
      {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
    </button>
  );

  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-2 focus:top-2">
        Skip to content
      </a>
      <MobileBar />
      <InstallBanner />
      <aside
        ref={aside}
        style={{ width: collapsed ? SIDEBAR_COLLAPSED : width }}
        className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-surface py-4 md:flex", collapsed ? "px-2" : "px-3")}
      >
        {!collapsed && <SidebarResizer aside={aside} width={width} onResize={setWidth} />}
        {collapsed ? (
          <div className="mb-3 flex flex-col items-center gap-2 font-semibold">
            <CompanyMark iconOnly />
            {toggle}
            <Suspense>
              <NotificationBell />
            </Suspense>
          </div>
        ) : (
          <div className="mb-5 flex items-center gap-1 px-2 font-semibold">
            <CompanyMark />
            <span className="ml-auto flex items-center">
              <Suspense>
                <NotificationBell />
              </Suspense>
              {toggle}
            </span>
          </div>
        )}
        <NavContent collapsed={collapsed} />
      </aside>
      <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none md:px-8">
        <Suspense>{children}</Suspense>
      </main>
      <Suspense>
        <TaskDrawer />
      </Suspense>
      {me && <RealtimeProvider userId={me.id} />}
      {me?.company.features.includes("time") && <TimerPill onDesktop={collapsed} />}
      <Suspense>
        <NotificationToasts />
        <UndoBar />
        {me?.company.features.includes("calls") && <IncomingCalls meId={me.id} />}
      </Suspense>
    </div>
  );
}
