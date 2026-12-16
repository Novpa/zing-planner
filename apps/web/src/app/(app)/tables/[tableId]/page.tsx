"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, History, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { tableName, type ViewConfig, type ViewDTO } from "@orbit/shared";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { useSpaces } from "@/lib/spaces";
import { applyView, groupRows } from "@/lib/table-query";
import { downloadText, tableToCsv } from "@/lib/table-csv";
import { canArchiveTable, useRestoreTable, useTable, useTableActions, useTableLive } from "@/lib/tables";
import { showUndo } from "@/lib/undo";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";
import { TablePageSkeleton } from "@/components/skeletons";
import { EmojiPicker } from "@/components/spaces/ui";
import { MenuItem, Popover } from "@/components/notes/popover";
import { Grid } from "@/components/tables/grid";
import { ViewToolbar } from "@/components/tables/view-toolbar";
import { RowPanel } from "@/components/tables/row-panel";
import { ImportDialog } from "@/components/tables/import-dialog";
import { Floating } from "@/components/tables/floating";
import { ActivityPanel } from "@/components/tables/history";
import type { Directory } from "@/components/tables/cells";

export default function TablePage() {
  const { tableId } = useParams<{ tableId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: users } = useUsers();
  const { data: spaces } = useSpaces();
  const { data: table, error } = useTable(tableId);
  const [problem, setProblem] = useState<string | null>(null);
  const onError = useCallback((message: string) => setProblem(message), []);
  const actions = useTableActions(tableId, onError);
  const restore = useRestoreTable();
  useTableLive(tableId, me?.id, !!table);

  const [viewParam, setViewParam] = useUrlState<string>("view", "");
  const [rowParam, setRowParam] = useUrlState<string>("row", "");
  const [search, setSearch] = useState("");
  const [importing, setImporting] = useState(false);
  const [activity, setActivity] = useState(false);

  const people: Directory = useMemo(() => new Map((users ?? []).map((u) => [u.id, { name: u.name, email: u.email, avatarColor: u.avatarColor }])), [users]);
  const view = table?.views.find((v) => v.id === viewParam) ?? table?.views[0];
  const config = useMemo<ViewConfig>(() => view?.config ?? { sorts: [], filters: [], groupBy: null, hidden: [] }, [view?.config]);
  const columns = useMemo(() => table?.columns.filter((c) => !config.hidden.includes(c.id)) ?? [], [table?.columns, config.hidden]);
  const rows = useMemo(() => (table ? applyView(table.rows, table.columns, config, search, people) : []), [table, config, search, people]);
  const groupCol = config.groupBy ? table?.columns.find((c) => c.id === config.groupBy) : undefined;
  const groups = useMemo(() => (groupCol ? groupRows(rows, groupCol, people) : null), [rows, groupCol, people]);

  useEffect(() => {
    if (!problem) return;
    const t = setTimeout(() => setProblem(null), 6000);
    return () => clearTimeout(t);
  }, [problem]);

  if (error) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="mb-2 text-lg font-semibold">{missing ? "Table not found" : "Couldn't open this table"}</h1>
        <p className="text-sm text-muted">{missing ? "It may be in a private space, or it was moved to the trash." : error.message}</p>
      </div>
    );
  }
  if (!table || !me || !view) return <TablePageSkeleton />;

  const space = spaces?.find((s) => s.id === table.spaceId);
  const folder = space?.folders.find((f) => f.id === table.folderId);
  const setConfig = (next: ViewConfig) => actions.updateView(view.id, { config: next });
  const openRow = table.rows.find((r) => r.id === rowParam);
  const openIndex = openRow ? rows.findIndex((r) => r.id === openRow.id) : -1;

  const archive = async () => {
    await actions.archive();
    router.push(space ? `/spaces/${space.id}` : "/spaces");
    showUndo(`“${tableName(table)}” moved to trash`, () => restore.mutate(table.id, { onSuccess: () => router.push(`/tables/${table.id}`) }));
  };

  return (
    <div className="-mb-6 flex h-[calc(100dvh-7rem)] flex-col md:h-[calc(100dvh-3rem)]">
      <nav aria-label="Breadcrumb" className="mb-2 flex min-w-0 items-center gap-1 text-sm text-muted">
        {space && (
          <Link href={`/spaces/${space.id}`} className="shrink-0 hover:text-foreground">
            {space.emoji} {space.name}
          </Link>
        )}
        {folder && (
          <>
            <span aria-hidden>›</span>
            <span className="truncate">
              {folder.emoji} {folder.name}
            </span>
          </>
        )}
      </nav>

      <div className="mb-3 flex items-center gap-2">
        <Popover
          trigger={({ toggle }) => (
            <button onClick={toggle} className="grid size-10 shrink-0 place-items-center rounded-lg text-2xl hover:bg-foreground/5" aria-label="Change icon">
              {table.emoji ?? "🗂️"}
            </button>
          )}
          panelClassName="w-72 p-3"
        >
          {(close) => (
            <div className="space-y-3">
              <EmojiPicker value={table.emoji ?? ""} onChange={(emoji) => (actions.updateTable({ emoji }), close())} />
              <Button variant="ghost" className="h-8 w-full" onClick={() => (actions.updateTable({ emoji: null }), close())}>
                Remove icon
              </Button>
            </div>
          )}
        </Popover>
        <input
          key={table.name}
          defaultValue={table.name}
          placeholder="Untitled table"
          aria-label="Table name"
          maxLength={200}
          onBlur={(e) => e.target.value.trim() !== table.name && actions.updateTable({ name: e.target.value.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="min-w-0 flex-1 rounded-lg bg-transparent px-1 text-2xl font-semibold outline-none placeholder:text-muted/60 focus:bg-foreground/5"
        />
        <Button variant="ghost" className="h-8 shrink-0 px-2 text-sm text-muted" onClick={() => setActivity(true)}>
          <History className="size-4" /> <span className="hidden sm:inline">Activity</span>
        </Button>
        <span className="shrink-0 text-sm text-muted">
          {rows.length === table.rows.length ? `${table.rows.length.toLocaleString()} rows` : `${rows.length.toLocaleString()} of ${table.rows.length.toLocaleString()} rows`}
        </span>
      </div>

      <ViewTabs views={table.views} current={view} onSelect={(v) => setViewParam(v.id === table.views[0].id ? "" : v.id)} actions={actions} />

      <div className="mb-3">
        <ViewToolbar
          columns={table.columns}
          config={config}
          onConfig={setConfig}
          search={search}
          onSearch={setSearch}
          people={people}
          onNewRow={() => actions.addRows([{}])}
          onImport={() => setImporting(true)}
          onExport={() => downloadText(`${tableName(table)}${view.name !== "All" ? ` – ${view.name}` : ""}.csv`, tableToCsv(columns, rows, people))}
          onArchive={canArchiveTable(me, table) ? archive : undefined}
        />
      </div>

      {problem && (
        <p role="alert" className="mb-2 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {problem}
        </p>
      )}

      <Grid
        tableId={table.id}
        columns={columns}
        rows={rows}
        merges={table.merges}
        groups={groups}
        people={people}
        actions={actions}
        canReorder={!config.sorts.length && !groupCol && !search && !config.filters.length}
        onOpenRow={setRowParam}
        onSort={(columnId, dir) => setConfig({ ...config, sorts: [{ columnId, dir }] })}
        onHide={(columnId) => setConfig({ ...config, hidden: [...config.hidden, columnId] })}
      />
      {rows.length === 0 && table.rows.length > 0 && <p className="mt-2 text-center text-sm text-muted">No rows match{search ? ` “${search}”` : " these filters"}.</p>}

      {openRow && (
        <RowPanel
          tableId={table.id}
          row={openRow}
          columns={table.columns}
          people={people}
          actions={actions}
          position={{ index: openIndex, count: rows.length }}
          onStep={(dir) => rows[openIndex + dir] && setRowParam(rows[openIndex + dir].id)}
          onClose={() => setRowParam("")}
        />
      )}
      {activity && <ActivityPanel tableId={table.id} people={people} onClose={() => setActivity(false)} />}
      {importing && (
        <ImportDialog
          target={{ kind: "append", table, actions }}
          people={people}
          onClose={() => (setImporting(false), void qc.invalidateQueries({ queryKey: ["table", table.id] }))}
        />
      )}
    </div>
  );
}

function ViewTabs({ views, current, onSelect, actions }: { views: ViewDTO[]; current: ViewDTO; onSelect: (v: ViewDTO) => void; actions: ReturnType<typeof useTableActions> }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  // The tab strip scrolls sideways, which would cut off a menu inside it: the menu is drawn above the page.
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const menuView = menu && views.find((v) => v.id === menu.id);
  const closeMenu = () => setMenu(null);
  return (
    <div role="tablist" aria-label="Views" className="mb-3 flex items-center gap-1 overflow-x-auto border-b border-border">
      {views.map((v) => {
        const active = v.id === current.id;
        return (
          <div key={v.id} className={cn("group/tab flex shrink-0 items-center border-b-2", active ? "border-accent" : "border-transparent")}>
            {renaming === v.id ? (
              <input
                autoFocus
                defaultValue={v.name}
                maxLength={60}
                aria-label="View name"
                onBlur={(e) => {
                  if (e.target.value.trim() && e.target.value.trim() !== v.name) actions.updateView(v.id, { name: e.target.value.trim() });
                  setRenaming(null);
                }}
                onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && (e.target as HTMLInputElement).blur()}
                className="h-8 w-32 rounded bg-foreground/5 px-2 text-sm outline-none"
              />
            ) : (
              <button
                role="tab"
                aria-selected={active}
                onClick={() => onSelect(v)}
                onDoubleClick={() => setRenaming(v.id)}
                className={cn("h-9 px-2.5 text-sm", active ? "font-medium text-foreground" : "text-muted hover:text-foreground")}
              >
                {v.name}
              </button>
            )}
            {active && renaming !== v.id && (
              <button
                onClick={(e) => {
                  const anchor = e.currentTarget;
                  setMenu((m) => (m?.id === v.id ? null : { id: v.id, anchor }));
                }}
                aria-haspopup="menu"
                aria-expanded={menu?.id === v.id}
                className="rounded p-1 text-muted hover:text-foreground"
                aria-label={`${v.name} view options`}
              >
                <MoreHorizontal className="size-3.5" />
              </button>
            )}
          </div>
        );
      })}
      <button
        onClick={() => {
          const id = actions.addView(`View ${views.length + 1}`);
          onSelect({ ...current, id });
          setRenaming(id);
        }}
        className="flex h-9 shrink-0 items-center gap-1 px-2 text-sm text-muted hover:text-foreground"
      >
        <Plus className="size-3.5" /> View
      </button>
      {menu && menuView && (
        <Floating anchor={menu.anchor} onClose={closeMenu} width={176}>
          <div role="menu">
            <MenuItem icon={Pencil} onClick={() => (setRenaming(menuView.id), closeMenu())}>
              Rename
            </MenuItem>
            <MenuItem
              icon={Copy}
              onClick={() => {
                const id = actions.addView(`${menuView.name} copy`, menuView.config);
                onSelect({ ...menuView, id });
                closeMenu();
              }}
            >
              Duplicate
            </MenuItem>
            <MenuItem
              icon={Trash2}
              danger
              disabled={views.length <= 1}
              onClick={() => (actions.deleteView(menuView.id), onSelect(views.find((x) => x.id !== menuView.id)!), closeMenu())}
            >
              Delete view
            </MenuItem>
          </div>
        </Floating>
      )}
    </div>
  );
}
