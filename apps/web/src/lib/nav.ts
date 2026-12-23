import { BarChart3, Building2, CalendarDays, CheckSquare, FolderKanban, HandCoins, LayoutTemplate, MessageSquare, Settings, Sun, Timer, Users, Video } from "lucide-react";
import type { Feature, MeDTO } from "@orbit/shared";

export interface NavItem {
  href: string;
  label: string;
  icon: typeof Sun;
  /** Second key of the "G then …" shortcut. */
  key: string;
  roles?: MeDTO["role"][];
  /** Only when the company has this feature on. */
  feature?: Feature;
  /** Only for the platform owner. */
  superAdmin?: boolean;
  /** Shown in the main menu (Settings lives with the profile instead). */
  inMenu?: boolean;
}

/** One list drives the sidebar, the mobile menu, the command menu and the G-shortcuts. */
export const NAV: NavItem[] = [
  { href: "/", label: "Today", icon: Sun, key: "d", inMenu: true },
  { href: "/tasks", label: "Tasks", icon: CheckSquare, key: "t", inMenu: true },
  { href: "/spaces", label: "Spaces", icon: FolderKanban, key: "p", inMenu: true },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, key: "c", inMenu: true },
  { href: "/templates", label: "Templates", icon: LayoutTemplate, key: "b", feature: "templates", inMenu: true },
  { href: "/time", label: "Time", icon: Timer, key: "l", feature: "time", inMenu: true },
  { href: "/chat", label: "Chat", icon: MessageSquare, key: "m", feature: "chat", inMenu: true },
  { href: "/calls", label: "Calls", icon: Video, key: "v", feature: "calls", inMenu: true },
  { href: "/donors", label: "Donor research", icon: HandCoins, key: "f", feature: "donors", roles: ["ADMIN"], inMenu: true },
  { href: "/reports", label: "Reports", icon: BarChart3, key: "r", feature: "reports", inMenu: true },
  { href: "/team", label: "Team", icon: Users, key: "e", roles: ["ADMIN", "MANAGER"], inMenu: true },
  { href: "/platform", label: "Companies", icon: Building2, key: "o", superAdmin: true, inMenu: true },
  { href: "/settings", label: "Settings", icon: Settings, key: "s" },
];

/** What this person gets: their role, their company's features, and the platform console if they run it. */
export const navFor = (me: Pick<MeDTO, "role" | "isSuperAdmin" | "company"> | undefined) =>
  NAV.filter((n) => (!n.roles || (me && n.roles.includes(me.role))) && (!n.feature || me?.company.features.includes(n.feature)) && (!n.superAdmin || me?.isSuperAdmin));
export const isActive = (href: string, pathname: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

/** True when the user is typing somewhere, so single-key shortcuts must not fire. */
export function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}
