import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Which company the current work is for. Every request after sign-in runs inside its company
 * (`requireAuth`), and `lib/prisma.ts` adds that company to every query on company data, so a
 * forgotten filter can't show one company's data to another.
 *
 * Work that isn't for one person (sign-in, background jobs, the platform console) runs `asSystem`
 * and must pick its company explicitly; a query on company data with no context at all throws.
 */
export type TenantContext = { companyId: string } | { system: true };

/** Inside a web request before sign-in is checked: no company yet, and no fallback either. */
const NONE = Object.freeze({ none: true as const });
const storage = new AsyncLocalStorage<TenantContext | typeof NONE>();
let fallback: TenantContext | undefined;

/** The company models: each row has a `companyId`, and queries on them are scoped automatically. */
export const SCOPED_MODELS = new Set([
  "User",
  "Team",
  "Space",
  "Folder",
  "Note",
  "NoteVersion",
  "Project",
  "Task",
  "Event",
  "TimeEntry",
  "Reminder",
  "Notification",
  "Channel",
  "Message",
  "Call",
  "CallRecording",
  "DataTable",
  "DataColumn",
  "DataRow",
  "DataView",
  "DataChange",
  "DataFile",
  "Planner",
  "SpaceEvent",
  "EventSeries",
  "DonorResearch",
  "DonorResearchRun",
]);

export function tenantContext(): TenantContext | undefined {
  const store = storage.getStore();
  return store === NONE ? undefined : ((store as TenantContext | undefined) ?? fallback);
}

/** Every web request starts here (app.ts), so request code never sees the test fallback below. */
export const outsideCompany = <T>(fn: () => T): T => storage.run(NONE, fn);

/** Tests only: the company that test code itself (outside requests and jobs) works in. */
export const setFallbackTenant = (ctx: TenantContext | undefined) => {
  fallback = ctx;
};

function run<T>(ctx: TenantContext, fn: () => T): T {
  return storage.run(ctx, () => {
    const result = fn();
    // Prisma queries are lazy: start them now, inside the context, rather than when the caller awaits.
    return result && typeof (result as { then?: unknown }).then === "function" ? ((result as unknown as PromiseLike<unknown>).then((v) => v) as T) : result;
  });
}

export const asCompany = <T>(companyId: string, fn: () => T): T => run({ companyId }, fn);
export const asSystem = <T>(fn: () => T): T => run({ system: true }, fn);

/** The current company; throws outside a company (e.g. in a job that forgot `asCompany`). */
export function currentCompanyId(): string {
  const ctx = tenantContext();
  if (!ctx || !("companyId" in ctx)) throw new Error("No company for this work (use asCompany)");
  return ctx.companyId;
}
