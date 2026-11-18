import { cn } from "@/lib/cn";

/**
 * Loading placeholders shaped like the real thing (same borders, paddings, avatars and text lines), so the
 * page doesn't jump when data arrives. Hidden from screen readers; the wrapper announces "Loading".
 */

/** One grey shape. Text lines are slightly shorter than the text they stand for. */
export function Bone({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <span className={cn("block animate-pulse rounded bg-foreground/[0.07]", className)} style={style} aria-hidden />;
}

function Loading({ children, className, label = "Loading" }: { children: React.ReactNode; className?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} className={className}>
      {children}
    </div>
  );
}

// Varying widths look like real content instead of a barcode.
const WIDTHS = ["w-3/5", "w-2/5", "w-4/5", "w-1/2", "w-2/3", "w-3/4"];
const width = (i: number) => WIDTHS[i % WIDTHS.length];

/** Matches TaskRow: checkbox circle, title + meta line, avatar on the right. */
export function TaskRowSkeleton({ i = 0 }: { i?: number }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <Bone className="size-[18px] shrink-0 rounded-full" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Bone className={cn("h-3.5 max-w-md", width(i))} />
        <Bone className="h-2.5 w-24" />
      </div>
      <Bone className="size-6 shrink-0 rounded-full" />
    </div>
  );
}

/** Matches TaskList: a group heading over a bordered card of rows. */
export function TaskListSkeleton({ groups = 2, rows = 3 }: { groups?: number; rows?: number }) {
  return (
    <Loading label="Loading tasks" className="space-y-5">
      {Array.from({ length: groups }, (_, g) => (
        <section key={g}>
          <div className="mb-1 flex items-center gap-1.5 px-1 py-1">
            <Bone className="size-4" />
            <Bone className="h-3.5 w-20" />
            <Bone className="h-3 w-4" />
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {Array.from({ length: g === 0 ? rows : Math.max(1, rows - 1) }, (_, r) => (
              <TaskRowSkeleton key={r} i={g * 3 + r} />
            ))}
          </div>
        </section>
      ))}
    </Loading>
  );
}

/** Matches the Kanban board: three columns of cards. */
export function BoardSkeleton() {
  return (
    <Loading label="Loading board" className="grid gap-4 md:grid-cols-3">
      {[3, 2, 1].map((cards, c) => (
        <div key={c} className="rounded-xl bg-foreground/[0.03] p-2">
          <div className="mb-2 flex items-center gap-2 px-1 py-1">
            <Bone className="h-3.5 w-20" />
            <Bone className="h-3 w-4" />
          </div>
          <div className="space-y-2">
            {Array.from({ length: cards }, (_, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border bg-surface p-3">
                <Bone className={cn("h-3.5", width(c + i))} />
                <div className="flex items-center justify-between">
                  <Bone className="h-2.5 w-16" />
                  <Bone className="size-5 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Loading>
  );
}

/** Matches the list page's cover header: icon tile, title, progress ring and stats. */
export function ListHeaderSkeleton() {
  return (
    <Loading label="Loading list">
      <Bone className="mb-3 h-4 w-40" />
      <div className="mb-6 flex flex-wrap items-start gap-4 rounded-3xl border border-border p-6">
        <Bone className="size-16 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1 space-y-3">
          <Bone className="h-7 w-56" />
          <Bone className="h-3.5 w-80 max-w-full" />
          <div className="flex items-center gap-3 pt-1">
            <Bone className="size-[34px] rounded-full" />
            <div className="space-y-1.5">
              <Bone className="h-4 w-10" />
              <Bone className="h-2.5 w-24" />
            </div>
          </div>
        </div>
        <Bone className="h-9 w-36 rounded-lg" />
      </div>
      <Bone className="mb-6 h-11 w-full rounded-xl" />
    </Loading>
  );
}

/** Matches ListCard: colored top edge, icon + name, progress ring + counts. */
export function ListCardSkeleton() {
  return (
    <div className="flex min-h-28 flex-col justify-between rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-start gap-2.5">
        <Bone className="size-7 rounded-lg" />
        <Bone className="mt-1 h-4 w-28" />
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Bone className="size-[22px] rounded-full" />
        <Bone className="h-3 w-24" />
      </div>
    </div>
  );
}

/** Matches a space card on /spaces. */
export function SpaceCardSkeleton() {
  return (
    <div className="flex min-h-36 flex-col rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-start gap-3">
        <Bone className="size-12 shrink-0 rounded-xl" />
        <div className="flex-1 space-y-2 pt-1">
          <Bone className="h-4.5 w-32" />
          <Bone className="h-3 w-24" />
        </div>
      </div>
      <div className="mt-auto flex items-center gap-3 pt-4">
        <Bone className="size-[26px] rounded-full" />
        <Bone className="h-3 w-32" />
      </div>
    </div>
  );
}

export function SpacesGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <Loading label="Loading spaces" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <SpaceCardSkeleton key={i} />
      ))}
    </Loading>
  );
}

/** Matches a space page: big header, then list tiles. */
export function SpacePageSkeleton() {
  return (
    <Loading label="Loading space" className="mx-auto max-w-5xl">
      <Bone className="mb-3 h-4 w-20" />
      <div className="mb-8 flex flex-wrap items-center gap-4 rounded-3xl border border-border p-6">
        <Bone className="size-16 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <Bone className="h-7 w-48" />
          <Bone className="h-3.5 w-36" />
        </div>
        <div className="flex gap-2">
          <Bone className="h-9 w-20 rounded-lg" />
          <Bone className="h-9 w-24 rounded-lg" />
          <Bone className="h-9 w-20 rounded-lg" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <ListCardSkeleton key={i} />
        ))}
      </div>
    </Loading>
  );
}

/** Matches the sidebar tree: space rows with indented list rows. */
export function SpaceTreeSkeleton() {
  return (
    <Loading label="Loading spaces" className="space-y-0.5">
      {[2, 1].map((lists, s) => (
        <div key={s}>
          <div className="flex items-center gap-1.5 py-1 pl-1">
            <Bone className="size-3.5" />
            <Bone className="size-4 rounded" />
            <Bone className={cn("h-3.5", s ? "w-16" : "w-20")} />
          </div>
          <div className="ml-3 space-y-0.5 border-l border-border pl-1">
            {Array.from({ length: lists }, (_, i) => (
              <div key={i} className="flex items-center gap-2 py-1 pl-2 pr-1">
                <Bone className="size-2.5 rounded-full" />
                <Bone className={cn("h-3", i ? "w-20" : "w-24")} />
                <Bone className="ml-auto size-3.5 rounded-full" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </Loading>
  );
}

/** Matches the note page: breadcrumb, big icon, title, meta line, then lines of text. */
export function NotePageSkeleton() {
  return (
    <Loading label="Loading note" className="mx-auto max-w-3xl">
      <div className="mb-4 flex h-8 items-center gap-2">
        <Bone className="h-3.5 w-28" />
        <Bone className="ml-auto h-3 w-12" />
        <Bone className="size-8 rounded-lg" />
      </div>
      <Bone className="mb-3 size-16 rounded-2xl" />
      <Bone className="h-9 w-2/3 max-w-md rounded-lg" />
      <Bone className="mt-3 h-3 w-32" />
      <div className="mt-8 space-y-3">
        {["w-11/12", "w-4/5", "w-full", "w-2/3", "w-3/4"].map((w) => (
          <Bone key={w} className={cn("h-4", w)} />
        ))}
      </div>
    </Loading>
  );
}

/** Matches a table page: title, view tabs, toolbar, then grid rows. */
export function TablePageSkeleton() {
  return (
    <Loading label="Loading table" className="flex h-[calc(100dvh-7rem)] flex-col md:h-[calc(100dvh-3rem)]">
      <Bone className="mb-3 h-3.5 w-28" />
      <Bone className="mb-4 h-8 w-64 rounded-lg" />
      <div className="mb-3 flex gap-2">
        <Bone className="h-8 w-56 rounded-lg" />
        <Bone className="h-8 w-20 rounded-lg" />
        <Bone className="h-8 w-20 rounded-lg" />
        <Bone className="ml-auto h-8 w-24 rounded-lg" />
      </div>
      <div className="flex-1 space-y-px overflow-hidden rounded-xl border border-border">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex h-9 items-center gap-4 px-3">
            <Bone className="h-3 w-40" />
            <Bone className="h-3 w-24" />
            <Bone className="h-3 w-32" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** Matches a person row (Team page): avatar, name + email, role select. */
export function PersonRowSkeleton({ i = 0 }: { i?: number }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Bone className="size-[34px] shrink-0 rounded-full" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Bone className={cn("h-3.5", i % 2 ? "w-28" : "w-36")} />
        <Bone className="h-3 w-44" />
      </div>
      <Bone className="h-9 w-32 rounded-lg" />
    </div>
  );
}

/** Matches a day of time entries (Time page): heading + total, then entry rows. */
export function TimeEntriesSkeleton() {
  return (
    <Loading label="Loading time entries" className="space-y-4">
      {[3, 2].map((rows, d) => (
        <section key={d}>
          <div className="mb-1.5 flex items-baseline justify-between px-1">
            <Bone className="h-3.5 w-32" />
            <Bone className="h-3.5 w-12" />
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Bone className={cn("h-3.5 max-w-sm", width(d + r))} />
                  <Bone className="h-2.5 w-28" />
                </div>
                <Bone className="h-3.5 w-12" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </Loading>
  );
}

/** Matches a call row (Calls page). */
export function CallRowsSkeleton() {
  return (
    <Loading label="Loading calls" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Bone className={cn("h-3.5", i ? "w-32" : "w-40")} />
            <Bone className="h-3 w-56 max-w-full" />
          </div>
          <Bone className="size-4" />
        </div>
      ))}
    </Loading>
  );
}

/** Matches the Reports header row: one big headline tile plus three KPI tiles, then a chart card. */
export function ReportsSkeleton() {
  return (
    <Loading label="Loading report" className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[1.3fr_repeat(3,1fr)]">
        <div className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <Bone className="h-3.5 w-24" />
          <Bone className="h-11 w-32" />
          <Bone className="h-3 w-48" />
        </div>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="space-y-3 rounded-xl border border-border bg-surface p-5">
            <Bone className="h-3.5 w-24" />
            <Bone className="h-8 w-14" />
            <Bone className="h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-border bg-surface p-5">
        <Bone className="mb-4 h-4 w-32" />
        <div className="flex h-44 items-end gap-3">
          {[40, 65, 30, 80, 55, 20, 10].map((h, i) => (
            <Bone key={i} className="flex-1 rounded-t-md rounded-b-none" style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
    </Loading>
  );
}

/** Matches Settings: a few cards of label + control rows. */
export function SettingsSkeleton() {
  return (
    <Loading label="Loading settings" className="mx-auto max-w-2xl space-y-6">
      <Bone className="h-7 w-28" />
      {[3, 3, 2].map((rows, c) => (
        <div key={c} className="rounded-xl border border-border bg-surface">
          <div className="space-y-1.5 border-b border-border px-5 py-3.5">
            <Bone className="h-4 w-28" />
            <Bone className="h-3 w-64 max-w-full" />
          </div>
          <div className="divide-y divide-border">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="flex items-center justify-between gap-3 px-5 py-3.5">
                <div className="space-y-1.5">
                  <Bone className={cn("h-3.5", r % 2 ? "w-24" : "w-32")} />
                  <Bone className="h-3 w-48" />
                </div>
                <Bone className="h-9 w-28 rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </Loading>
  );
}

/** Matches the Calendar's week grid: header row and hour lines. */
export function CalendarSkeleton() {
  return (
    <Loading label="Loading calendar" className="flex h-full min-h-96 flex-col overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex border-b border-border">
        <div className="w-14 shrink-0" />
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex flex-1 justify-center py-2.5">
            <Bone className="h-3.5 w-12" />
          </div>
        ))}
      </div>
      <div className="flex-1 divide-y divide-border/60">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex h-12">
            <div className="flex w-14 shrink-0 justify-end pr-2 pt-1">
              <Bone className="h-2.5 w-8" />
            </div>
          </div>
        ))}
      </div>
    </Loading>
  );
}
