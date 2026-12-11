import { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { addDays, endOfWeek, format, startOfDay } from "date-fns";
import type { User } from "@prisma/client";
import { NOTE_MARKDOWN_MAX, PRIORITIES, type AssistantAction, type Feature, type Priority, type TaskDTO, type TaskStatus } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError } from "../lib/http";
import type { LlmAttachment, ToolDeclaration } from "../lib/llm";
import type { AccessClaims } from "../lib/tokens";
import * as tasksService from "./tasks.service";
import * as eventsService from "./events.service";
import * as reportsService from "./reports.service";
import * as timeEntriesService from "./time-entries.service";
import * as sources from "./assistant-sources";
import { visibleSpaceWhere } from "./spaces.service";

/** A problem the model can fix (bad date, unknown name): returned to it as `{ error }`, not thrown to the user. */
class ToolError extends Error {}

export interface ToolContext {
  /** The company's features: tools for switched-off ones aren't there. */
  features: readonly Feature[];
  auth: AccessClaims;
  user: User;
  tz: string;
  now: Date;
  /** Collects proposed changes for the UI to confirm. */
  propose: (action: AssistantAction) => void;
  /** Hands a file (PDF/image) to the model; false once a question has had its share. */
  attach: (file: LlmAttachment) => boolean;
}

// ---------- Date helpers (the model speaks local time in the user's timezone)

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?$/;

export function parseLocal(value: string, tz: string): { date: Date; hasTime: boolean } {
  const v = value.trim();
  const m = v.match(LOCAL_RE);
  if (m) {
    const [, y, mo, d, h, mi] = m;
    const date = new Date(new TZDate(+y, +mo - 1, +d, h ? +h : 0, mi ? +mi : 0, tz).getTime());
    if (!Number.isNaN(date.getTime())) return { date, hasTime: h !== undefined };
  }
  const date = new Date(v); // full ISO with offset
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(v) && !Number.isNaN(date.getTime())) return { date, hasTime: true };
  throw new ToolError(`Couldn't read "${value}". Use YYYY-MM-DD or YYYY-MM-DDTHH:mm in the user's timezone.`);
}

const fmtLocal = (d: Date | string | number, tz: string, withTime = true) =>
  format(new TZDate(new Date(d).getTime(), tz), withTime ? "yyyy-MM-dd'T'HH:mm" : "yyyy-MM-dd");
const dayStart = (ctx: ToolContext, offsetDays = 0) => new Date(addDays(startOfDay(new TZDate(ctx.now, ctx.tz)), offsetDays).getTime());

// ---------- Name resolution (models know names, not ids)

/** Lists the user can see (never other people's private spaces), as "Space › Folder › List". */
async function visibleLists(ctx: ToolContext) {
  const lists = await prisma.project.findMany({
    where: { archived: false, space: visibleSpaceWhere(ctx.auth) },
    select: { id: true, name: true, spaceId: true, space: { select: { name: true } }, folder: { select: { name: true } } },
    orderBy: [{ space: { position: "asc" } }, { position: "asc" }],
  });
  return lists.map((l) => ({ ...l, path: [l.space.name, l.folder?.name, l.name].filter(Boolean).join(" › ") }));
}

const NAMES_IN_ERRORS = 40;
const nameList = (names: string[]) => (names.length > NAMES_IN_ERRORS ? `${names.slice(0, NAMES_IN_ERRORS).join(", ")}, …` : names.join(", ")) || "none";

/** A list by name ("Website", or "Marketing › Website" to pick the space), within a space if one is given. */
async function resolveList(name: string | undefined, ctx: ToolContext, spaceId?: string) {
  if (!name) return undefined;
  const lists = (await visibleLists(ctx)).filter((l) => !spaceId || l.spaceId === spaceId);
  const q = name.trim().toLowerCase().replace(/^#/, "");
  const parts = q.split(/\s*[›>/]\s*/).filter(Boolean);
  const listName = parts.at(-1)!;
  const within = parts.length > 1 ? lists.filter((l) => l.path.toLowerCase().includes(parts[0])) : lists;
  const exact = within.filter((l) => l.name.toLowerCase() === listName);
  const matches = exact.length ? exact : within.filter((l) => l.name.toLowerCase().includes(listName));
  if (matches.length === 1) return matches[0];
  if (!matches.length) {
    throw new ToolError(`The user has no access to a list called "${name}"${spaceId ? " in that space" : ""}. Lists they can see: ${nameList(lists.map((l) => l.path))}. Don't guess about other lists.`);
  }
  throw new ToolError(`"${name}" matches several lists: ${matches.map((l) => l.path).join(", ")}. Ask which one.`);
}

async function resolveSpaceArg(name: string | undefined, ctx: ToolContext) {
  return name ? sources.resolveSpace(ctx.auth, name) : undefined;
}

async function resolvePerson(name: string | undefined, ctx: ToolContext) {
  if (!name) return undefined;
  const q = name.trim().toLowerCase().replace(/^@/, "");
  if (["me", "myself", "i"].includes(q)) return { id: ctx.user.id, name: ctx.user.name };
  const people = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } });
  const exact = people.filter((p) => p.name.toLowerCase() === q);
  const matches = exact.length ? exact : people.filter((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().includes(q));
  if (matches.length === 1) return matches[0];
  if (!matches.length) throw new ToolError(`Nobody named "${name}" in this workspace.`);
  throw new ToolError(`"${name}" could be: ${matches.map((p) => p.name).join(", ")}. Ask which one.`);
}

function compactTask(t: TaskDTO, tz: string) {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    due: t.dueAt ? fmtLocal(t.dueAt, tz, t.dueHasTime) : null,
    list: t.project?.name ?? null,
    assignee: t.assignee?.name ?? null,
    estimate_min: t.estimateMin,
    tracked_min: t.trackedMin,
    next_scheduled: t.nextBlock ? fmtLocal(t.nextBlock.startAt, tz) : null,
    subtasks: t.subtaskCount.total ? `${t.subtaskCount.done}/${t.subtaskCount.total} done` : undefined,
  };
}

// ---------- Tool definitions

type Args = Record<string, unknown>;
interface Tool {
  declaration: ToolDeclaration;
  /** Short progress text shown while it runs. */
  status: string;
  run: (args: Args, ctx: ToolContext) => Promise<unknown>;
  /** Only offered when the company has this feature (or one of these). */
  feature?: Feature | Feature[];
}

const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", description });
const oneOf = (values: readonly string[], description: string) => ({ type: "string", enum: [...values], description });
const STATUS_GROUPS: Record<string, TaskStatus[]> = { open: ["TODO", "IN_PROGRESS"], done: ["DONE"], all: ["TODO", "IN_PROGRESS", "DONE"] };

const tools: Record<string, Tool> = {
  list_tasks: {
    status: "Looking at tasks…",
    declaration: {
      name: "list_tasks",
      description: "List tasks the user can see. Defaults to the user's own open tasks.",
      parameters: {
        type: "object" as const,
        properties: {
          scope: oneOf(["mine", "everyone"], "'mine' = assigned to the user (default); 'everyone' = all tasks they can see"),
          status: oneOf(["open", "done", "all"], "Default 'open'"),
          due: oneOf(["overdue", "today", "this_week", "next_7_days", "any"], "Due-date filter; default 'any'"),
          space: str("Space name: only tasks in that space's lists"),
          list: str("List name (or 'Space › List'): only tasks in that list"),
          search: str("Words in the title"),
          limit: int("Max results, default 25, max 50"),
        },
      },
    },
    async run(a, ctx) {
      const today = dayStart(ctx);
      const due: Record<string, { dueFrom?: Date; dueTo?: Date }> = {
        overdue: { dueTo: today },
        today: { dueFrom: today, dueTo: dayStart(ctx, 1) },
        this_week: { dueFrom: today, dueTo: new Date(addDays(endOfWeek(new TZDate(ctx.now, ctx.tz), { weekStartsOn: 1 }), 0).getTime() + 1) },
        next_7_days: { dueFrom: today, dueTo: dayStart(ctx, 7) },
        any: {},
      };
      const status = STATUS_GROUPS[String(a.status ?? "open")] ?? STATUS_GROUPS.open;
      const space = await resolveSpaceArg(a.space as string | undefined, ctx);
      const list = await resolveList(a.list as string | undefined, ctx, space?.id);
      const tasks = await tasksService.list(ctx.auth, {
        assigneeId: a.scope === "everyone" ? undefined : "me",
        status: a.due === "overdue" ? STATUS_GROUPS.open : status,
        projectId: list?.id,
        spaceId: space?.id,
        q: (a.search as string) || undefined,
        ...(due[String(a.due ?? "any")] ?? {}),
      });
      const limit = Math.min(Math.max(Number(a.limit) || 25, 1), 50);
      return { total: tasks.length, tasks: tasks.slice(0, limit).map((t) => compactTask(t, ctx.tz)) };
    },
  },

  get_task: {
    status: "Opening the task…",
    declaration: {
      name: "get_task",
      description: "Full details of one task, including description and subtasks.",
      parameters: { type: "object" as const, properties: { task_id: str("Task id from list_tasks") }, required: ["task_id"] },
    },
    async run(a, ctx) {
      const t = await tasksService.getDetail(ctx.auth, String(a.task_id));
      return {
        ...compactTask(t, ctx.tz),
        description: t.description ? t.description.slice(0, 1500) : null,
        subtasks: t.subtasks.map((s) => ({ id: s.id, title: s.title, status: s.status })),
      };
    },
  },

  list_calendar: {
    status: "Checking the calendar…",
    declaration: {
      name: "list_calendar",
      description: "Calendar blocks (meetings and scheduled task time) between two dates, inclusive.",
      parameters: {
        type: "object" as const,
        properties: {
          from_date: str("YYYY-MM-DD"),
          to_date: str("YYYY-MM-DD (inclusive)"),
          person: str("Someone else's name (managers/admins only); omit for the user's own calendar"),
        },
        required: ["from_date", "to_date"],
      },
    },
    async run(a, ctx) {
      const from = parseLocal(String(a.from_date), ctx.tz).date;
      const to = new Date(addDays(new TZDate(parseLocal(String(a.to_date), ctx.tz).date.getTime(), ctx.tz), 1).getTime());
      if (to.getTime() - from.getTime() > 31 * 86_400_000) throw new ToolError("Ask for at most 31 days at a time.");
      const person = await resolvePerson(a.person as string | undefined, ctx);
      const events = await eventsService.list(ctx.auth, { from, to, userId: person?.id });
      return {
        events: events.map((e) => ({
          title: e.title,
          start: fmtLocal(e.startAt, ctx.tz, !e.allDay),
          end: fmtLocal(e.endAt, ctx.tz, !e.allDay),
          all_day: e.allDay,
          task_id: e.taskId,
          task_status: e.task?.status,
        })),
      };
    },
  },

  find_free_time: {
    status: "Looking for free time…",
    declaration: {
      name: "find_free_time",
      description: "Free gaps in the user's working hours on a day (after now if it's today).",
      parameters: {
        type: "object" as const,
        properties: { date: str("YYYY-MM-DD"), min_minutes: int("Only gaps at least this long; default 30") },
        required: ["date"],
      },
    },
    async run(a, ctx) {
      const day = parseLocal(String(a.date), ctx.tz).date;
      let start = new Date(day.getTime() + ctx.user.workStartMin * 60_000);
      const end = new Date(day.getTime() + ctx.user.workEndMin * 60_000);
      if (start < ctx.now) start = new Date(Math.ceil(ctx.now.getTime() / (15 * 60_000)) * 15 * 60_000);
      if (start >= end) return { free: [], note: "No working time left on that day." };
      const events = (await eventsService.list(ctx.auth, { from: start, to: end })).filter((e) => !e.allDay);
      const min = Number(a.min_minutes) || 30;
      const free: { start: string; end: string; minutes: number }[] = [];
      let cursor = start;
      for (const e of [...events].sort((x, y) => x.startAt.localeCompare(y.startAt))) {
        const s = new Date(e.startAt);
        if (s > cursor && (s.getTime() - cursor.getTime()) / 60_000 >= min) free.push({ start: fmtLocal(cursor, ctx.tz), end: fmtLocal(s, ctx.tz), minutes: (s.getTime() - cursor.getTime()) / 60_000 });
        const eEnd = new Date(e.endAt);
        if (eEnd > cursor) cursor = eEnd;
      }
      if ((end.getTime() - cursor.getTime()) / 60_000 >= min) free.push({ start: fmtLocal(cursor, ctx.tz), end: fmtLocal(end, ctx.tz), minutes: (end.getTime() - cursor.getTime()) / 60_000 });
      return { working_hours: `${fmtLocal(day.getTime() + ctx.user.workStartMin * 60_000, ctx.tz)}–${fmtLocal(end, ctx.tz).slice(11)}`, free };
    },
  },

  time_summary: {
    feature: "time",
    status: "Crunching your time…",
    declaration: {
      name: "time_summary",
      description: "Tracked time, completed tasks, overdue count, utilization, time by list (and by person for 'team') for a date range.",
      parameters: {
        type: "object" as const,
        properties: {
          from_date: str("YYYY-MM-DD"),
          to_date: str("YYYY-MM-DD (inclusive)"),
          scope: oneOf(["me", "team"], "'team' only for managers/admins; default 'me'"),
        },
        required: ["from_date", "to_date"],
      },
    },
    async run(a, ctx) {
      const from = parseLocal(String(a.from_date), ctx.tz).date;
      const to = new Date(addDays(new TZDate(parseLocal(String(a.to_date), ctx.tz).date.getTime(), ctx.tz), 1).getTime());
      const r = await reportsService.summary(ctx.auth, { from, to, scope: a.scope === "team" ? "team" : "me" });
      return {
        tracked_min: r.totals.trackedMin,
        planned_min: r.totals.plannedMin,
        completed_tasks: r.totals.completed,
        overdue_now: r.totals.overdueNow,
        utilization_pct: r.totals.capacityMin ? Math.round((r.totals.trackedMin / r.totals.capacityMin) * 100) : null,
        previous_period: { tracked_min: r.previous.trackedMin, completed_tasks: r.previous.completed },
        by_list: r.byProject.slice(0, 8).map((p) => ({ list: p.name, tracked_min: p.trackedMin, completed: p.completed })),
        by_person: r.byPerson.map((p) => ({ name: p.name, tracked_min: p.trackedMin, completed: p.completed, overdue: p.overdueNow })),
        estimates: r.estimates.ratio ? `finished tasks took ${r.estimates.ratio.toFixed(2)}x their estimates` : null,
      };
    },
  },

  list_spaces: {
    status: "Looking through your spaces…",
    declaration: {
      name: "list_spaces",
      description:
        "The spaces the user has access to, with their folders and lists (and open task counts). Anything not here is private to other people or doesn't exist: never mention or guess at it.",
      parameters: { type: "object" as const, properties: {} },
    },
    async run(_a, ctx) {
      const spaces = await prisma.space.findMany({
        where: visibleSpaceWhere(ctx.auth),
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          name: true,
          isPrivate: true,
          folders: { select: { name: true }, orderBy: { position: "asc" } },
          lists: {
            where: { archived: false },
            orderBy: { position: "asc" },
            select: { name: true, folder: { select: { name: true } }, _count: { select: { tasks: { where: { status: { in: ["TODO", "IN_PROGRESS"] }, parentId: null } } } } },
          },
        },
      });
      return {
        spaces: spaces.map((s) => ({
          space: s.name,
          private: s.isPrivate,
          lists: s.lists.filter((l) => !l.folder).map((l) => ({ list: l.name, open_tasks: l._count.tasks })),
          folders: s.folders.map((f) => ({
            folder: f.name,
            lists: s.lists.filter((l) => l.folder?.name === f.name).map((l) => ({ list: l.name, open_tasks: l._count.tasks })),
          })),
        })),
      };
    },
  },

  list_people: {
    status: "Checking the team…",
    declaration: { name: "list_people", description: "Everyone in the workspace (names and roles).", parameters: { type: "object" as const, properties: {} } },
    run: async () => ({
      people: (await prisma.user.findMany({ where: { active: true }, select: { name: true, role: true }, orderBy: { name: "asc" } })).map((p) => ({ name: p.name, role: p.role.toLowerCase() })),
    }),
  },

  get_running_timer: {
    feature: "time",
    status: "Checking your timer…",
    declaration: { name: "get_running_timer", description: "The user's currently running timer, if any.", parameters: { type: "object" as const, properties: {} } },
    async run(_a, ctx) {
      const t = await timeEntriesService.getCurrent(ctx.auth);
      return t ? { running: true, task: t.task?.title ?? null, task_id: t.taskId, started: fmtLocal(t.startedAt, ctx.tz) } : { running: false };
    },
  },

  // ---------- Reading the workspace: tables, notes, files (for reviews and strategy documents)

  list_sources: {
    feature: ["tables", "notes"],
    status: "Looking through your spaces…",
    declaration: {
      name: "list_sources",
      description: "Every space the user can see, with its tables (row counts) and notes. Start here for reviews and strategy work.",
      parameters: { type: "object" as const, properties: {} },
    },
    run: (_a, ctx) => sources.listSources(ctx.auth, ctx.features, ctx.tz),
  },

  search_sources: {
    feature: ["tables", "notes"],
    status: "Searching tables and notes…",
    declaration: {
      name: "search_sources",
      description: "Find table rows, tables and notes containing some words.",
      parameters: { type: "object" as const, properties: { query: str("Words to look for") }, required: ["query"] },
    },
    run: (a, ctx) => sources.searchSources(ctx.auth, ctx.features, String(a.query ?? "")),
  },

  read_table: {
    feature: "tables",
    status: "Reading a table…",
    declaration: {
      name: "read_table",
      description: "A table's columns and rows (up to 200 rows per call; use next_offset for more). Cells with files list file_ids for read_file. For counts, totals and patterns in big tables use table_stats instead of paging.",
      parameters: {
        type: "object" as const,
        properties: { table_id: str("table_id from list_sources or search_sources"), offset: int("Rows to skip, from next_offset; default 0") },
        required: ["table_id"],
      },
    },
    run: (a, ctx) => sources.readTable(ctx.auth, String(a.table_id), Number(a.offset) || 0, ctx.tz),
  },

  table_stats: {
    feature: "tables",
    status: "Crunching the numbers…",
    declaration: {
      name: "table_stats",
      description:
        "Statistics over ALL rows of a table, computed exactly: per column the filled count, sum/avg/median/min/max for numbers, earliest/latest dates, and value counts for categories. With group_by, the same per group (e.g. attrition by department). Use it for any table too big to read fully, and for numbers in reviews.",
      parameters: {
        type: "object" as const,
        properties: {
          table_id: str("table_id from list_sources or search_sources"),
          group_by: str("Column name to group rows by (optional)"),
          columns: { type: "array", items: { type: "string" }, description: "Only these column names (recommended with group_by)" },
        },
        required: ["table_id"],
      },
    },
    run: (a, ctx) =>
      sources.tableStats(ctx.auth, String(a.table_id), { groupBy: a.group_by ? String(a.group_by) : undefined, columns: Array.isArray(a.columns) ? a.columns.map(String) : undefined }, ctx.tz),
  },

  read_note: {
    feature: "notes",
    status: "Reading a note…",
    declaration: {
      name: "read_note",
      description: "A note's full text.",
      parameters: { type: "object" as const, properties: { note_id: str("note_id from list_sources or search_sources") }, required: ["note_id"] },
    },
    run: (a, ctx) => sources.readNote(ctx.auth, String(a.note_id), ctx.tz),
  },

  read_file: {
    feature: "files",
    status: "Reading a file…",
    declaration: {
      name: "read_file",
      description: `A file from a table cell. Text, Word (.docx) and Excel (.xlsx, every sheet) files come back as text; PDFs and images are attached for you to read (at most ${sources.ATTACHMENTS_PER_QUESTION} per question).`,
      parameters: { type: "object" as const, properties: { file_id: str("file_id from read_table") }, required: ["file_id"] },
    },
    run: (a, ctx) => sources.readFile(ctx.auth, String(a.file_id), ctx.attach),
  },

  // ---------- Proposals: never write. They become cards the user confirms.

  propose_create_task: {
    status: "Drafting a task…",
    declaration: {
      name: "propose_create_task",
      description: "Suggest a new task. The user must confirm before it's created.",
      parameters: {
        type: "object" as const,
        properties: {
          title: str("Short, action-oriented title"),
          due: str("YYYY-MM-DD, or YYYY-MM-DDTHH:mm for a specific time"),
          estimate_min: int("Estimated minutes"),
          priority: oneOf(PRIORITIES, "Default MEDIUM"),
          space: str("Space name, to find the list in"),
          list: str("List name (or 'Space › List'); see list_spaces"),
          assignee: str("Person's name; default the user"),
        },
        required: ["title"],
      },
    },
    async run(a, ctx) {
      const title = String(a.title ?? "").trim().slice(0, 300);
      if (!title) throw new ToolError("A title is required.");
      const due = a.due ? parseLocal(String(a.due), ctx.tz) : undefined;
      const space = await resolveSpaceArg(a.space as string | undefined, ctx);
      const [project, assignee] = await Promise.all([resolveList(a.list as string | undefined, ctx, space?.id), resolvePerson(a.assignee as string | undefined, ctx)]);
      const priority = PRIORITIES.includes(a.priority as Priority) ? (a.priority as Priority) : undefined;
      const estimate = Number(a.estimate_min) > 0 ? Math.round(Number(a.estimate_min)) : undefined;
      const bits = [
        due && `due ${format(new TZDate(due.date.getTime(), ctx.tz), due.hasTime ? "EEE d MMM, h:mm a" : "EEE d MMM")}`,
        estimate && `${estimate} min`,
        project && project.name,
        assignee && assignee.id !== ctx.user.id && `for ${assignee.name}`,
        priority && priority !== "MEDIUM" && priority.toLowerCase(),
      ].filter(Boolean);
      ctx.propose({
        id: randomUUID(),
        type: "create_task",
        summary: `Create “${title}”${bits.length ? ` (${bits.join(", ")})` : ""}`,
        input: {
          title,
          ...(due && { dueAt: due.date.toISOString(), dueHasTime: due.hasTime }),
          ...(estimate && { estimateMin: estimate }),
          ...(priority && { priority }),
          ...(project && { projectId: project.id }),
          ...(assignee && { assigneeId: assignee.id }),
        },
      });
      return { proposed: true, note: "Shown to the user to confirm. Not created yet." };
    },
  },

  propose_update_task: {
    status: "Drafting a change…",
    declaration: {
      name: "propose_update_task",
      description: "Suggest changing an existing task (complete it, reschedule, reprioritize…). The user must confirm.",
      parameters: {
        type: "object" as const,
        properties: {
          task_id: str("Task id from list_tasks/get_task"),
          status: oneOf(["TODO", "IN_PROGRESS", "DONE", "CANCELLED"], "New status"),
          due: str("New due date YYYY-MM-DD or YYYY-MM-DDTHH:mm, or 'none' to clear"),
          priority: oneOf(PRIORITIES, "New priority"),
          estimate_min: int("New estimate in minutes"),
          title: str("New title"),
        },
        required: ["task_id"],
      },
    },
    async run(a, ctx) {
      const task = await tasksService.findVisible(ctx.auth, String(a.task_id));
      const patch: Extract<AssistantAction, { type: "update_task" }>["patch"] = {};
      const changes: string[] = [];
      if (a.status) {
        patch.status = a.status as TaskStatus;
        changes.push(a.status === "DONE" ? "mark done" : `status → ${String(a.status).toLowerCase().replace("_", " ")}`);
      }
      if (a.due) {
        if (String(a.due).toLowerCase() === "none") {
          patch.dueAt = null;
          changes.push("clear due date");
        } else {
          const due = parseLocal(String(a.due), ctx.tz);
          patch.dueAt = due.date.toISOString();
          patch.dueHasTime = due.hasTime;
          changes.push(`due ${format(new TZDate(due.date.getTime(), ctx.tz), due.hasTime ? "EEE d MMM, h:mm a" : "EEE d MMM")}`);
        }
      }
      if (a.priority && PRIORITIES.includes(a.priority as Priority)) {
        patch.priority = a.priority as Priority;
        changes.push(`priority → ${String(a.priority).toLowerCase()}`);
      }
      if (Number(a.estimate_min) > 0) {
        patch.estimateMin = Math.round(Number(a.estimate_min));
        changes.push(`estimate ${patch.estimateMin} min`);
      }
      if (a.title) {
        patch.title = String(a.title).trim().slice(0, 300);
        changes.push(`rename to “${patch.title}”`);
      }
      if (!changes.length) throw new ToolError("Nothing to change.");
      ctx.propose({ id: randomUUID(), type: "update_task", taskId: task.id, patch, summary: `“${task.title}”: ${changes.join(", ")}` });
      return { proposed: true, note: "Shown to the user to confirm. Not changed yet." };
    },
  },

  propose_schedule_block: {
    status: "Drafting a calendar block…",
    declaration: {
      name: "propose_schedule_block",
      description: "Suggest a block on the user's calendar, optionally for a task. The user must confirm. Check find_free_time first.",
      parameters: {
        type: "object" as const,
        properties: {
          start: str("YYYY-MM-DDTHH:mm"),
          end: str("YYYY-MM-DDTHH:mm (or give duration_min)"),
          duration_min: int("Length in minutes if no end"),
          task_id: str("Task to work on in this block"),
          title: str("Block title (defaults to the task's title)"),
        },
        required: ["start"],
      },
    },
    async run(a, ctx) {
      const start = parseLocal(String(a.start), ctx.tz);
      if (!start.hasTime) throw new ToolError("Give a start time, e.g. 2026-11-09T14:00.");
      const end = a.end ? parseLocal(String(a.end), ctx.tz).date : new Date(start.date.getTime() + (Number(a.duration_min) || 60) * 60_000);
      if (end <= start.date) throw new ToolError("The block must end after it starts.");
      if (end.getTime() - start.date.getTime() > 12 * 3_600_000) throw new ToolError("Keep blocks under 12 hours.");
      const task = a.task_id ? await tasksService.findVisible(ctx.auth, String(a.task_id)) : null;
      const title = (a.title ? String(a.title) : task?.title)?.trim().slice(0, 300);
      if (!title) throw new ToolError("Give a title or a task_id.");
      const when = `${format(new TZDate(start.date.getTime(), ctx.tz), "EEE d MMM, h:mm")}–${format(new TZDate(end.getTime(), ctx.tz), "h:mm a")}`;
      ctx.propose({
        id: randomUUID(),
        type: "schedule_block",
        summary: `Block ${when}: “${title}”`,
        input: { startAt: start.date.toISOString(), endAt: end.toISOString(), ...(task ? { taskId: task.id } : {}), ...(a.title || !task ? { title } : {}) },
      });
      return { proposed: true, note: "Shown to the user to confirm. Not on the calendar yet." };
    },
  },

  propose_start_timer: {
    feature: "time",
    status: "Drafting a timer…",
    declaration: {
      name: "propose_start_timer",
      description: "Suggest starting the time tracker, optionally on a task. The user must confirm.",
      parameters: { type: "object" as const, properties: { task_id: str("Task to track"), note: str("What they're working on, if no task") } },
    },
    async run(a, ctx) {
      const task = a.task_id ? await tasksService.findVisible(ctx.auth, String(a.task_id)) : null;
      const note = a.note ? String(a.note).trim().slice(0, 200) : undefined;
      ctx.propose({
        id: randomUUID(),
        type: "start_timer",
        summary: `Start timer${task ? ` on “${task.title}”` : note ? `: ${note}` : ""}`,
        input: { ...(task && { taskId: task.id }), ...(note && !task && { note }) },
      });
      return { proposed: true, note: "Shown to the user to confirm." };
    },
  },

  propose_strategy_document: {
    feature: "notes",
    status: "Writing the strategy document…",
    declaration: {
      name: "propose_strategy_document",
      description:
        "Suggest saving a strategy document (or review) as a new note in a space. The user must confirm. Only call it once the user has said which space; ask them first otherwise.",
      parameters: {
        type: "object" as const,
        properties: {
          space: str("Name of the space the user chose"),
          content: str("The whole document in markdown: # headings, paragraphs, - bullets, 1. steps, | tables |, **bold**, and [links](/tables/...) to its sources. No title line: the note is titled automatically."),
        },
        required: ["space", "content"],
      },
    },
    async run(a, ctx) {
      const content = String(a.content ?? "").trim();
      if (content.length < 50) throw new ToolError("Write the whole document in content.");
      if (content.length > NOTE_MARKDOWN_MAX) throw new ToolError(`Keep the document under ${NOTE_MARKDOWN_MAX.toLocaleString("en")} characters.`);
      const space = await sources.resolveSpace(ctx.auth, String(a.space ?? ""));
      // Always a new note, dated, so earlier strategy documents are kept.
      const title = `Strategy document — ${format(new TZDate(ctx.now.getTime(), ctx.tz), "d MMM yyyy")}`;
      ctx.propose({
        id: randomUUID(),
        type: "create_note",
        spaceName: space.name,
        summary: `Save “${title}” in ${space.name}`,
        input: { spaceId: space.id, title, markdown: content.replace(/^#\s+Strategy document.*\n+/i, "") },
      });
      return { proposed: true, title, note: "Shown to the user to confirm, with a preview. Not saved yet." };
    },
  },
};

/** The tools for a company with these features. */
const offered = (tool: Tool, features: readonly Feature[]) => !tool.feature || [tool.feature].flat().some((f) => features.includes(f));
export const toolDeclarationsFor = (features: readonly Feature[]) => Object.values(tools).filter((t) => offered(t, features)).map((t) => t.declaration);
export const toolStatus = (name: string) => tools[name]?.status ?? "Working…";

/** Runs one tool call. Errors become `{ error }` so the model can recover or explain. */
export async function runTool(name: string, args: Args, ctx: ToolContext): Promise<Record<string, unknown>> {
  const tool = tools[name];
  if (!tool || !offered(tool, ctx.features)) return { error: `Unknown tool ${name}` };
  try {
    return (await tool.run(args ?? {}, ctx)) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ToolError || err instanceof sources.SourceError) return { error: err.message };
    // Permission/not-found errors from services: tell the model without leaking internals.
    if (err instanceof HttpError) return { error: err.message };
    console.error(`[assistant] tool ${name} failed`, err);
    return { error: "That lookup failed." };
  }
}
