"use client";

import { useRef, useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { History, RotateCcw, X } from "lucide-react";
import type { HistoryEntryDTO, RowDTO } from "@orbit/shared";
import { useRestoreChange, useTableHistory } from "@/lib/tables";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { Avatar, Button } from "@/components/ui";
import type { Directory } from "./cells";

const when = (iso: string) => formatDistanceToNowStrict(new Date(iso), { addSuffix: true });
const quote = (s: string | undefined) => (s ? `“${s}”` : "");

/** One change in words: "changed Status from Active to Paused". */
function describe(e: HistoryEntryDTO, withRow: boolean): { action: React.ReactNode; detail?: React.ReactNode } {
  const m = e.meta;
  const col = <b className="font-medium text-foreground">{m.columnName}</b>;
  const onRow = withRow && m.rowLabel ? <span className="text-muted"> on {quote(m.rowLabel)}</span> : null;
  const labels = m.rowLabels?.length ? `${m.rowLabels.map((l) => quote(l)).join(", ")}${(m.count ?? 0) > m.rowLabels.length ? "…" : ""}` : null;
  const rows = (n = m.count ?? 1) => `${n} row${n === 1 ? "" : "s"}`;
  switch (e.kind) {
    case "cell":
      if (m.restored)
        return {
          action: (
            <>
              restored {col} to {m.afterText ? quote(m.afterText) : "empty"}
              {onRow}
            </>
          ),
        };
      if (!m.beforeText)
        return {
          action: (
            <>
              set {col}
              {onRow}
            </>
          ),
          detail: <span className="text-foreground">{m.afterText}</span>,
        };
      if (!m.afterText)
        return {
          action: (
            <>
              cleared {col}
              {onRow}
            </>
          ),
          detail: <s className="text-muted">{m.beforeText}</s>,
        };
      return {
        action: (
          <>
            changed {col}
            {onRow}
          </>
        ),
        detail: (
          <>
            <s className="text-muted">{m.beforeText}</s> → <span className="text-foreground">{m.afterText}</span>
          </>
        ),
      };
    case "rows:create":
      return {
        action: (
          <>
            {m.restored ? "restored" : "added"} {rows()}
          </>
        ),
        detail: labels && <span className="text-muted">{labels}</span>,
      };
    case "rows:delete":
      return { action: <>deleted {rows()}</>, detail: labels && <span className="text-muted">{labels}</span> };
    case "column:create":
      return {
        action: (
          <>
            {m.restored ? "restored" : "added"} the column {col}
          </>
        ),
      };
    case "column:update":
      return { action: <>changed the column {col}</>, detail: <span className="text-muted">{m.changes?.join(" · ")}</span> };
    case "column:delete":
      return {
        action: <>deleted the column {col}</>,
        detail: (m.count ?? 0) > 0 && (
          <span className="text-muted">
            It had {m.count} value{m.count === 1 ? "" : "s"}
          </span>
        ),
      };
    case "merge":
      return {
        action: (
          <>
            merged {m.rows} × {m.columns} cells from {col}
          </>
        ),
        detail: (m.cleared ?? 0) > 0 && (
          <span className="text-muted">
            Cleared {m.cleared} value{m.cleared === 1 ? "" : "s"}
          </span>
        ),
      };
    case "unmerge":
      return {
        action: (
          <>
            {m.restored ? "undid the merge of" : "unmerged"} {m.rows} × {m.columns} cells from {col}
          </>
        ),
      };
  }
}

const RESTORE_LABEL: Partial<Record<HistoryEntryDTO["kind"], string>> = {
  cell: "Undo",
  "rows:delete": "Restore rows",
  "column:delete": "Restore column",
  merge: "Undo merge",
};

/** A list of changes with Undo/Restore; the newest first, more on demand. */
export function HistoryList({ tableId, people, rowId, userId, row }: { tableId: string; people: Directory; rowId?: string; userId?: string; row?: RowDTO }) {
  const { data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useTableHistory(tableId, { rowId, userId });
  const restore = useRestoreChange(tableId);
  const entries = data?.pages.flatMap((p) => p.entries) ?? [];
  const creator = row?.createdById ? people.get(row.createdById) : undefined;

  if (isLoading)
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-10 animate-pulse rounded-lg bg-foreground/5" />
        ))}
      </div>
    );
  return (
    <div>
      {!entries.length && !row && <p className="py-8 text-center text-sm text-muted">No changes yet.</p>}
      <ol className="space-y-3">
        {entries.map((e) => {
          const who = e.userId ? people.get(e.userId) : undefined;
          const { action, detail } = describe(e, !rowId);
          const label = RESTORE_LABEL[e.kind];
          return (
            <li key={e.id} className="flex gap-2.5">
              {who ? <Avatar name={who.name} color={who.avatarColor} size={24} /> : <span className="size-6 shrink-0 rounded-full bg-foreground/10" />}
              <div className="min-w-0 flex-1 text-sm">
                <p className="text-muted">
                  <b className="font-medium text-foreground">{who?.name ?? "Someone"}</b> {action}
                </p>
                {detail && <p className="mt-0.5 break-words">{detail}</p>}
                <p className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                  <time dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                    {when(e.at)}
                  </time>
                  {label && e.canRestore && (
                    <button
                      onClick={() => restore.mutate(e.id)}
                      disabled={restore.isPending && restore.variables === e.id}
                      className="inline-flex items-center gap-1 rounded px-1 font-medium text-accent hover:bg-accent/10 disabled:opacity-50"
                    >
                      <RotateCcw className="size-3" /> {label}
                    </button>
                  )}
                </p>
              </div>
            </li>
          );
        })}
        {row && !hasNextPage && (
          <li className="flex gap-2.5 text-sm text-muted">
            {creator ? <Avatar name={creator.name} color={creator.avatarColor} size={24} /> : <span className="size-6 shrink-0 rounded-full bg-foreground/10" />}
            <p>
              <b className="font-medium text-foreground">{creator?.name ?? "Someone"}</b> created this row · {when(row.createdAt)}
            </p>
          </li>
        )}
      </ol>
      {hasNextPage && (
        <Button variant="ghost" className="mt-3 h-8 w-full text-sm" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
          {isFetchingNextPage ? "Loading…" : "Show older changes"}
        </Button>
      )}
    </div>
  );
}

/** Everything that happened in a table, with a filter by person. */
export function ActivityPanel({ tableId, people, onClose }: { tableId: string; people: Directory; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, onClose);
  const [userId, setUserId] = useState("");
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal aria-label="Table activity" className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface shadow-2xl">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <History className="size-4 text-muted" aria-hidden />
          <h2 className="font-medium">Activity</h2>
          <select
            aria-label="Filter by person"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className="ml-auto h-8 max-w-40 rounded-lg border border-border bg-surface px-1.5 text-sm"
          >
            <option value="">Everyone</option>
            {[...people].map(([id, p]) => (
              <option key={id} value={id}>
                {p.name}
              </option>
            ))}
          </select>
          <Button variant="ghost" className="h-8 px-2" aria-label="Close" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <HistoryList key={userId} tableId={tableId} people={people} userId={userId || undefined} />
        </div>
      </div>
    </div>
  );
}
