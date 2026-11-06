import * as chrono from "chrono-node";
import type { Priority } from "@orbit/shared";

export interface QuickAddContext {
  projects: { id: string; name: string }[];
  users: { id: string; name: string }[];
  now?: Date;
}

export type QuickAddChip =
  | { kind: "date"; label: string }
  | { kind: "estimate"; label: string }
  | { kind: "project"; label: string }
  | { kind: "assignee"; label: string }
  | { kind: "priority"; label: string };

export interface ParsedQuickAdd {
  title: string;
  dueAt: Date | null;
  dueHasTime: boolean;
  estimateMin: number | null;
  projectId: string | null;
  assigneeId: string | null;
  priority: Priority | null;
  chips: QuickAddChip[];
}

const PRIORITY_WORDS: Record<string, Priority> = {
  low: "LOW",
  med: "MEDIUM",
  medium: "MEDIUM",
  normal: "MEDIUM",
  high: "HIGH",
  urgent: "URGENT",
  "1": "URGENT",
  "2": "HIGH",
  "3": "MEDIUM",
  "4": "LOW",
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

type Span = [start: number, end: number];

/**
 * Parses "Review deck tomorrow 3pm 1h #website !high @sam" into task fields.
 * Unrecognised #tags / @mentions are left in the title untouched.
 */
export function parseQuickAdd(input: string, ctx: QuickAddContext): ParsedQuickAdd {
  const now = ctx.now ?? new Date();
  const spans: Span[] = [];
  const chips: QuickAddChip[] = [];
  const result: ParsedQuickAdd = {
    title: "",
    dueAt: null,
    dueHasTime: false,
    estimateMin: null,
    projectId: null,
    assigneeId: null,
    priority: null,
    chips,
  };

  for (const m of input.matchAll(/(^|\s)#([\w-]+)/g)) {
    if (result.projectId) break;
    const tag = slug(m[2]);
    const project = ctx.projects.find((p) => slug(p.name) === tag) ?? ctx.projects.find((p) => slug(p.name).startsWith(tag));
    if (!project) continue;
    result.projectId = project.id;
    chips.push({ kind: "project", label: project.name });
    spans.push([m.index + m[1].length, m.index + m[0].length]);
  }

  for (const m of input.matchAll(/(^|\s)@([\w.-]+)/g)) {
    if (result.assigneeId) break;
    const tag = slug(m[2]);
    const user =
      ctx.users.find((u) => slug(u.name) === tag) ??
      ctx.users.find((u) => slug(u.name.split(/\s+/)[0]) === tag) ??
      ctx.users.find((u) => slug(u.name).startsWith(tag));
    if (!user) continue;
    result.assigneeId = user.id;
    chips.push({ kind: "assignee", label: user.name });
    spans.push([m.index + m[1].length, m.index + m[0].length]);
  }

  for (const m of input.matchAll(/(^|\s)!(\w+)/g)) {
    const priority = PRIORITY_WORDS[m[2].toLowerCase()];
    if (!priority || result.priority) continue;
    result.priority = priority;
    chips.push({ kind: "priority", label: priority.toLowerCase() });
    spans.push([m.index + m[1].length, m.index + m[0].length]);
  }

  // Durations: "1h", "1.5h", "90m", "1h30m", "2 hours", optionally preceded by "for".
  const duration =
    /(^|\s)(?:for\s+)?(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)(?:\s*(\d+)\s*(?:m|min|mins|minutes?))?|(\d+)\s*(?:m|min|mins|minutes?))(?=\s|$)/i;
  const d = input.match(duration);
  if (d && d.index !== undefined) {
    const minutes = d[2] ? Math.round(parseFloat(d[2]) * 60) + (d[3] ? parseInt(d[3], 10) : 0) : parseInt(d[4], 10);
    if (minutes > 0) {
      result.estimateMin = minutes;
      chips.push({ kind: "estimate", label: formatMinutes(minutes) });
      spans.push([d.index + d[1].length, d.index + d[0].length]);
    }
  }

  // Blank out what we've consumed (same length keeps indices stable) before date parsing.
  let masked = input;
  for (const [s, e] of spans) masked = masked.slice(0, s) + " ".repeat(e - s) + masked.slice(e);

  const date = chrono.parse(masked, now, { forwardDate: true })[0];
  if (date) {
    const hasTime = date.start.isCertain("hour");
    const due = date.start.date();
    if (!hasTime) due.setHours(0, 0, 0, 0);
    result.dueAt = due;
    result.dueHasTime = hasTime;
    chips.unshift({ kind: "date", label: formatDue(due, hasTime, now) });

    // Swallow a connecting word just before the date ("due Friday", "by 5pm").
    const before = masked.slice(0, date.index).match(/(?:^|\s)(?:due|by|on|at|before)\s+$/i);
    const start = before ? date.index - before[0].trimStart().length : date.index;
    spans.push([start, date.index + date.text.length]);
  }

  let title = "";
  let cursor = 0;
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    title += input.slice(cursor, s);
    cursor = Math.max(cursor, e);
  }
  title += input.slice(cursor);
  result.title = title.replace(/\s+/g, " ").trim();
  return result;
}

export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "Today", "Tomorrow 3pm", "Fri", "Nov 12, 9:30am" */
export function formatDue(due: Date, hasTime: boolean, now = new Date()): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(due) - startOf(now)) / 86_400_000);
  let label: string;
  if (days === 0) label = "Today";
  else if (days === 1) label = "Tomorrow";
  else if (days === -1) label = "Yesterday";
  else if (days > 1 && days < 7) label = due.toLocaleDateString("en-US", { weekday: "short" });
  else
    label = due.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      ...(due.getFullYear() !== now.getFullYear() && { year: "numeric" }),
    });
  if (!hasTime) return label;
  const time = due
    .toLocaleTimeString("en-US", { hour: "numeric", minute: due.getMinutes() ? "2-digit" : undefined })
    .replace(" ", "")
    .toLowerCase();
  return `${label} ${time}`;
}

/** Parses "90", "90m", "1h", "1.5h", "1h 30m" into minutes. */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10) || null;
  const m = s.match(/^(?:(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?)?\s*(?:(\d+)\s*m(?:ins?|inutes?)?)?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const total = Math.round(parseFloat(m[1] ?? "0") * 60) + parseInt(m[2] ?? "0", 10);
  return total > 0 ? total : null;
}
