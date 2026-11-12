import { BarChart3, CalendarDays, CheckSquare, FolderKanban, MessageSquare, Settings, Sun, Timer, Users, Video } from "lucide-react";
import type { Role } from "@orbit/shared";

export interface NavItem {
  href: string;
  label: string;
  icon: typeof Sun;
  /** Second key of the "G then …" shortcut. */
  key: string;
  roles?: Role[];
  /** Shown in the main menu (Settings lives with the profile instead). */
  inMenu?: boolean;
}

/** One list drives the sidebar, the mobile menu, the command menu and the G-shortcuts. */
export const NAV: NavItem[] = [
  { href: "/", label: "Today", icon: Sun, key: "d", inMenu: true },
  { href: "/tasks", label: "Tasks", icon: CheckSquare, key: "t", inMenu: true },
  { href: "/spaces", label: "Spaces", icon: FolderKanban, key: "p", inMenu: true },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, key: "c", inMenu: true },
  { href: "/time", label: "Time", icon: Timer, key: "l", inMenu: true },
  { href: "/chat", label: "Chat", icon: MessageSquare, key: "m", inMenu: true },
  { href: "/calls", label: "Calls", icon: Video, key: "v", inMenu: true },
  { href: "/reports", label: "Reports", icon: BarChart3, key: "r", inMenu: true },
  { href: "/team", label: "Team", icon: Users, key: "e", roles: ["ADMIN", "MANAGER"], inMenu: true },
  { href: "/settings", label: "Settings", icon: Settings, key: "s" },
];

export const navFor = (role: Role | undefined) => NAV.filter((n) => !n.roles || (role && n.roles.includes(role)));
export const isActive = (href: string, pathname: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

/** True when the user is typing somewhere, so single-key shortcuts must not fire. */
export function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}
