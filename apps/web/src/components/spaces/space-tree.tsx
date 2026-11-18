"use client";

import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableAttributes,
} from "@dnd-kit/core";
import type { SyntheticListenerMap } from "@dnd-kit/core/dist/hooks/utilities";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRight, FilePlus, FileText, FolderPlus, GripVertical, Lock, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import { listProgress, noteTitle, positionBetween, tableName, type FolderDTO, type ListSummaryDTO, type NoteSummaryDTO, type SpaceDTO, type TableSummaryDTO } from "@orbit/shared";
import { TASK_DRAG_TYPE, useSpaces, useUpdateFolder, useUpdateList, useUpdateSpace } from "@/lib/spaces";
import { useFeature } from "@/lib/company";
import { useCreateTable } from "@/lib/tables";
import { canAddSubpage, canDeleteNote, notePath, notesIn, subpagesOf, useCreateNote, useTrashNote, useUpdateNote } from "@/lib/notes";
import { useMe } from "@/lib/auth";
import { useUpdateTask } from "@/lib/tasks";
import { cn } from "@/lib/cn";
import { ItemDialog, type ItemDialogState } from "./item-dialog";
import { ItemIcon, ProgressRing } from "./ui";
import { SpaceTreeSkeleton } from "@/components/skeletons";

/** Sortable ids: "s:<spaceId>", "f:<folderId>", "l:<listId>", "n:<noteId>". Drop zones on headers: "cs:<spaceId>", "cf:<folderId>". */
type Parsed = { type: "s" | "f" | "l" | "n" | "cs" | "cf"; id: string };
const parse = (id: string | number): Parsed => {
  const [type, ...rest] = String(id).split(":");
  return { type: type as Parsed["type"], id: rest.join(":") };
};

const COLLAPSED_KEY = "orbit.spaces-collapsed.v1";
function useCollapsed() {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setCollapsed(new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]")));
    } catch {
      /* fresh start */
    }
  }, []);
  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        /* private mode */
      }
      return next;
    });
  }, []);
  return { collapsed, toggle };
}

type Container = { spaceId: string; folderId: string | null };
const containerLists = (spaces: SpaceDTO[], c: Container) => {
  const space = spaces.find((s) => s.id === c.spaceId);
  return (c.folderId ? space?.folders.find((f) => f.id === c.folderId)?.lists : space?.lists) ?? [];
};
const containerOfList = (spaces: SpaceDTO[], listId: string): Container | null => {
  for (const s of spaces) {
    if (s.lists.some((l) => l.id === listId)) return { spaceId: s.id, folderId: null };
    for (const f of s.folders) if (f.lists.some((l) => l.id === listId)) return { spaceId: s.id, folderId: f.id };
  }
  return null;
};
const spaceOfFolder = (spaces: SpaceDTO[], folderId: string) => spaces.find((s) => s.folders.some((f) => f.id === folderId))?.id ?? null;
const findTreeNote = (spaces: SpaceDTO[], id: string) => spaces.flatMap((s) => s.notes).find((n) => n.id === id);

/** Notes sit in a space or folder (top level) or under another note; siblings share all three. */
type NotePlace = { spaceId: string; folderId: string | null; parentId: string | null };
const samePlace = (a: NotePlace, b: NotePlace) => a.spaceId === b.spaceId && a.folderId === b.folderId && a.parentId === b.parentId;
const siblingsAt = (spaces: SpaceDTO[], p: NotePlace) =>
  (spaces.find((s) => s.id === p.spaceId)?.notes ?? []).filter((n) => samePlace(n, p)).sort((a, b) => a.position - b.position);

/** Prefer what the pointer is over (nested containers), else the nearest item. */
const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length ? within : closestCenter(args);
};

export function SpaceTree({ mobile, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const { data, isLoading } = useSpaces();
  const [spaces, setSpaces] = useState<SpaceDTO[]>([]);
  useEffect(() => {
    if (data) setSpaces(data);
  }, [data]);
  const { collapsed, toggle } = useCollapsed();
  const [dialog, setDialog] = useState<ItemDialogState | null>(null);
  const [active, setActive] = useState<Parsed | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const updateSpace = useUpdateSpace();
  const updateFolder = useUpdateFolder();
  const updateList = useUpdateList();
  const updateNote = useUpdateNote();
  const createNote = useCreateNote();
  const createTable = useCreateTable();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const activeLabel = useMemo(() => {
    if (!active) return null;
    if (active.type === "s") return spaces.find((s) => s.id === active.id)?.name;
    if (active.type === "f") return spaces.flatMap((s) => s.folders).find((f) => f.id === active.id)?.name;
    if (active.type === "n") {
      const note = findTreeNote(spaces, active.id);
      return note && `${note.emoji ?? "📄"} ${noteTitle(note)}`;
    }
    return spaces.flatMap((s) => [...s.lists, ...s.folders.flatMap((f) => f.lists)]).find((l) => l.id === active.id)?.name;
  }, [active, spaces]);

  function onDragEnd({ active: a, over }: DragEndEvent) {
    setActive(null);
    if (!over || a.id === over.id) return;
    const from = parse(a.id);
    const to = parse(over.id);

    if (from.type === "s") {
      if (to.type !== "s") return;
      const ids = spaces.map((s) => s.id);
      const moved = arrayMove(spaces, ids.indexOf(from.id), ids.indexOf(to.id));
      const i = moved.findIndex((s) => s.id === from.id);
      const position = positionBetween(moved[i - 1]?.position, moved[i + 1]?.position);
      setSpaces(moved.map((s) => (s.id === from.id ? { ...s, position } : s)));
      updateSpace.mutate({ id: from.id, patch: { position } });
      return;
    }

    if (from.type === "f") {
      const fromSpace = spaceOfFolder(spaces, from.id)!;
      const targetSpace = to.type === "f" ? spaceOfFolder(spaces, to.id) : to.type === "cs" || to.type === "s" ? to.id : to.type === "l" ? containerOfList(spaces, to.id)?.spaceId : to.type === "cf" ? spaceOfFolder(spaces, to.id) : null;
      if (!targetSpace) return;
      if (targetSpace === fromSpace && to.type === "f") {
        const space = spaces.find((s) => s.id === fromSpace)!;
        const ids = space.folders.map((f) => f.id);
        const moved = arrayMove(space.folders, ids.indexOf(from.id), ids.indexOf(to.id));
        const i = moved.findIndex((f) => f.id === from.id);
        const position = positionBetween(moved[i - 1]?.position, moved[i + 1]?.position);
        setSpaces(spaces.map((s) => (s.id === space.id ? { ...s, folders: moved.map((f) => (f.id === from.id ? { ...f, position } : f)) } : s)));
        updateFolder.mutate({ id: from.id, patch: { position } });
      } else if (targetSpace !== fromSpace) {
        const folder = spaces.find((s) => s.id === fromSpace)!.folders.find((f) => f.id === from.id)!;
        setSpaces(
          spaces.map((s) =>
            s.id === fromSpace ? { ...s, folders: s.folders.filter((f) => f.id !== from.id) } : s.id === targetSpace ? { ...s, folders: [...s.folders, { ...folder, spaceId: s.id }] } : s,
          ),
        );
        updateFolder.mutate({ id: from.id, patch: { spaceId: targetSpace } });
      }
      return;
    }

    if (from.type === "n") return moveNote(from.id, to);

    // Lists: into another list's spot, or onto a space/folder header (end of that container).
    const source = containerOfList(spaces, from.id);
    const target: Container | null =
      to.type === "l" ? containerOfList(spaces, to.id) : to.type === "cf" || to.type === "f" ? { spaceId: spaceOfFolder(spaces, to.id)!, folderId: to.id } : { spaceId: to.id, folderId: null };
    if (!source || !target) return;
    const list = containerLists(spaces, source).find((l) => l.id === from.id)!;
    const sameContainer = source.spaceId === target.spaceId && source.folderId === target.folderId;
    let nextLists = containerLists(spaces, target).filter((l) => l.id !== from.id);
    const overIndex = to.type === "l" ? nextLists.findIndex((l) => l.id === to.id) : -1;
    let insertAt = nextLists.length;
    if (overIndex >= 0) {
      const sourceIndex = sameContainer ? containerLists(spaces, source).findIndex((l) => l.id === from.id) : -1;
      const targetIndexBefore = containerLists(spaces, target).findIndex((l) => l.id === to.id);
      insertAt = sameContainer && sourceIndex < targetIndexBefore ? overIndex + 1 : overIndex;
    }
    const position = positionBetween(nextLists[insertAt - 1]?.position, nextLists[insertAt]?.position);
    const placed = { ...list, spaceId: target.spaceId, folderId: target.folderId, position };
    nextLists = [...nextLists.slice(0, insertAt), placed, ...nextLists.slice(insertAt)];

    setSpaces(
      spaces.map((s) => {
        const strip = (lists: ListSummaryDTO[]) => lists.filter((l) => l.id !== from.id);
        const fill = (c: Container, lists: ListSummaryDTO[]) => (c.spaceId === target.spaceId && c.folderId === target.folderId ? nextLists : strip(lists));
        return {
          ...s,
          lists: fill({ spaceId: s.id, folderId: null }, s.lists),
          folders: s.folders.map((f) => ({ ...f, lists: fill({ spaceId: s.id, folderId: f.id }, f.lists) })),
        };
      }),
    );
    updateList.mutate({ id: from.id, patch: { spaceId: target.spaceId, folderId: target.folderId, position } });
  }

  /** Notes: next to another note (same level), or onto a space/folder header (top level, at the end). */
  function moveNote(id: string, to: Parsed) {
    const note = findTreeNote(spaces, id);
    if (!note) return;
    const over = to.type === "n" ? findTreeNote(spaces, to.id) : undefined;
    const target: NotePlace | null = over
      ? { spaceId: over.spaceId, folderId: over.folderId, parentId: over.parentId }
      : to.type === "cs" || to.type === "s"
        ? { spaceId: to.id, folderId: null, parentId: null }
        : to.type === "cf" || to.type === "f"
          ? { spaceId: spaceOfFolder(spaces, to.id)!, folderId: to.id, parentId: null }
          : to.type === "l"
            ? { ...containerOfList(spaces, to.id)!, parentId: null }
            : null;
    if (!target?.spaceId || over?.id === id) return;

    const before = siblingsAt(spaces, target).filter((n) => n.id !== id);
    let insertAt = before.length;
    if (over) {
      const overIndex = before.findIndex((n) => n.id === over.id);
      const all = siblingsAt(spaces, target);
      const movingDown = samePlace(note, target) && all.findIndex((n) => n.id === id) < all.findIndex((n) => n.id === over.id);
      insertAt = movingDown ? overIndex + 1 : overIndex;
    }
    const position = positionBetween(before[insertAt - 1]?.position, before[insertAt]?.position);
    setSpaces(
      spaces.map((s) => ({
        ...s,
        notes: s.notes.filter((n) => n.id !== id).concat(s.id === target.spaceId ? [{ ...note, ...target, position }] : []),
      })),
    );
    const patch = target.parentId ? { parentId: target.parentId, position } : { spaceId: target.spaceId, folderId: target.folderId, parentId: null, position };
    updateNote.mutate({ id, patch });
  }

  const go = (href: string) => {
    onNavigate?.();
    router.push(href);
  };
  const newNote = (place: { spaceId?: string; folderId?: string; parentId?: string }) => go(`/notes/${createNote.create(place)}`);
  const newTable = (place: { spaceId: string; folderId?: string }) => go(`/tables/${createTable.create(place)}`);

  return (
    <div className="mt-4">
      <div className="mb-1 flex items-center px-2.5">
        <Link href="/spaces" onClick={onNavigate} className={cn("text-[11px] font-semibold uppercase tracking-wider text-muted hover:text-foreground", pathname === "/spaces" && "text-accent")}>
          Spaces
        </Link>
        <button onClick={() => setDialog({ kind: "space", mode: "create" })} className={cn("ml-auto rounded-md text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-2" : "p-1")} aria-label="New space">
          <Plus className="size-3.5" />
        </button>
      </div>

      {isLoading && <SpaceTreeSkeleton />}
      {!isLoading && spaces.length === 0 && (
        <button onClick={() => setDialog({ kind: "space", mode: "create" })} className="mx-2.5 w-[calc(100%-1.25rem)] rounded-lg border border-dashed border-border px-2 py-3 text-left text-xs text-muted hover:border-accent hover:text-foreground">
          Create your first space to group lists, e.g. 📣 Marketing.
        </button>
      )}

      <DndContext sensors={sensors} collisionDetection={collision} onDragStart={(e: DragStartEvent) => setActive(parse(e.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
        <SortableContext items={spaces.map((s) => `s:${s.id}`)} strategy={verticalListSortingStrategy}>
          <ul className="space-y-0.5">
            {spaces.map((space) => (
              <SpaceRow
                key={space.id}
                space={space}
                mobile={mobile}
                collapsed={collapsed}
                toggle={toggle}
                pathname={pathname}
                onNavigate={onNavigate}
                onNewList={(folderId) => setDialog({ kind: "list", mode: "create", spaceId: space.id, folderId })}
                onNewNote={(place) => newNote({ spaceId: space.id, ...place })}
                onNewTable={(folderId) => newTable({ spaceId: space.id, ...(folderId && { folderId }) })}
                onNewFolder={() => setDialog({ kind: "folder", mode: "create", spaceId: space.id })}
                onEditFolder={(folder) => setDialog({ kind: "folder", mode: "edit", folder })}
              />
            ))}
          </ul>
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {activeLabel && <div className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm shadow-xl ring-2 ring-accent/30">{activeLabel}</div>}
        </DragOverlay>
      </DndContext>

      {dialog && <ItemDialog state={dialog} onClose={() => setDialog(null)} onSaved={(id) => dialog.kind === "list" && dialog.mode === "create" && go(`/lists/${id}`)} />}
    </div>
  );
}

function Grip({ listeners, attributes, label, mobile }: { listeners: SyntheticListenerMap | undefined; attributes: DraggableAttributes; label: string; mobile?: boolean }) {
  return (
    <button
      {...listeners}
      {...attributes}
      aria-label={label}
      className={cn("shrink-0 cursor-grab touch-none rounded text-muted/60 hover:text-foreground focus-visible:opacity-100 active:cursor-grabbing", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100")}
    >
      <GripVertical className="size-3.5" />
    </button>
  );
}

function SpaceRow({
  space,
  mobile,
  collapsed,
  toggle,
  pathname,
  onNavigate,
  onNewList,
  onNewNote,
  onNewTable,
  onNewFolder,
  onEditFolder,
}: {
  space: SpaceDTO;
  mobile?: boolean;
  collapsed: Set<string>;
  toggle: (id: string) => void;
  pathname: string;
  onNavigate?: () => void;
  onNewList: (folderId: string | null) => void;
  onNewNote: (place: { folderId?: string; parentId?: string }) => void;
  onNewTable: (folderId?: string) => void;
  onNewFolder: () => void;
  onEditFolder: (folder: FolderDTO) => void;
}) {
  const sortable = useSortable({ id: `s:${space.id}` });
  const notesOn = useFeature("notes");
  const tablesOn = useFeature("tables");
  const drop = useDroppable({ id: `cs:${space.id}` });
  const open = !collapsed.has(space.id);
  const active = pathname === `/spaces/${space.id}`;
  const row = cn("group/row flex items-center gap-1 rounded-lg pr-1 text-sm", mobile ? "min-h-11" : "py-1");

  return (
    <li ref={sortable.setNodeRef} style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }} className={cn(sortable.isDragging && "opacity-40")}>
      <div ref={drop.setNodeRef} className={cn(row, drop.isOver && "bg-accent/10 ring-1 ring-accent/40", active && "bg-accent/10")}>
        <button onClick={() => toggle(space.id)} aria-expanded={open} aria-label={open ? `Collapse ${space.name}` : `Expand ${space.name}`} className={cn("rounded text-muted hover:text-foreground", mobile ? "p-2" : "p-0.5")}>
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </button>
        <Link href={`/spaces/${space.id}`} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn("flex min-w-0 flex-1 items-center gap-1.5 font-medium", active ? "text-accent" : "hover:text-foreground")}>
          <span className="text-base leading-none" aria-hidden>
            {space.emoji}
          </span>
          <span className="truncate">{space.name}</span>
          {space.isPrivate && <Lock className="size-3 shrink-0 text-muted" aria-label="Private" />}
        </Link>
        <button onClick={onNewFolder} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New folder in ${space.name}`}>
          <FolderPlus className="size-3.5" />
        </button>
        {notesOn && (
            <button onClick={() => onNewNote({})} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New note in ${space.name}`}>
            <FilePlus className="size-3.5" />
          </button>
        )}
        {tablesOn && (
          <button onClick={() => onNewTable()} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New table in ${space.name}`}>
            <Table2 className="size-3.5" />
          </button>
        )}
        <button onClick={() => onNewList(null)} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New list in ${space.name}`}>
          <Plus className="size-3.5" />
        </button>
        <Grip listeners={sortable.listeners} attributes={sortable.attributes} label={`Drag to reorder ${space.name}`} mobile={mobile} />
      </div>

      {open && (
        <div className="ml-3 border-l border-border pl-1">
          <SortableContext items={space.lists.map((l) => `l:${l.id}`)} strategy={verticalListSortingStrategy}>
            <ul>
              {space.lists.map((list) => (
                <ListRow key={list.id} list={list} mobile={mobile} pathname={pathname} onNavigate={onNavigate} />
              ))}
            </ul>
          </SortableContext>
          <NoteRows space={space} notes={notesIn(space, null)} mobile={mobile} collapsed={collapsed} toggle={toggle} pathname={pathname} onNavigate={onNavigate} onNewNote={onNewNote} />
          <TableRows tables={tablesIn(space, null)} mobile={mobile} pathname={pathname} onNavigate={onNavigate} />
          <SortableContext items={space.folders.map((f) => `f:${f.id}`)} strategy={verticalListSortingStrategy}>
            <ul>
              {space.folders.map((folder) => (
                <FolderRow
                  key={folder.id}
                  space={space}
                  folder={folder}
                  mobile={mobile}
                  collapsed={collapsed}
                  toggle={toggle}
                  pathname={pathname}
                  onNavigate={onNavigate}
                  onNewList={() => onNewList(folder.id)}
                  onNewNote={onNewNote}
                  onNewTable={() => onNewTable(folder.id)}
                  onEdit={() => onEditFolder(folder)}
                />
              ))}
            </ul>
          </SortableContext>
          {space.lists.length + space.folders.length + space.notes.length + space.tables.length === 0 && (
            <p className="px-2 py-1 text-xs text-muted">
              <button onClick={() => onNewList(null)} className="hover:text-foreground">
                + Add a list
              </button>{" "}
              ·{" "}
              <button onClick={() => onNewNote({})} className="hover:text-foreground">
                note
              </button>
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function FolderRow({
  space,
  folder,
  mobile,
  collapsed,
  toggle,
  pathname,
  onNavigate,
  onNewList,
  onNewNote,
  onNewTable,
  onEdit,
}: {
  space: SpaceDTO;
  folder: FolderDTO;
  mobile?: boolean;
  collapsed: Set<string>;
  toggle: (id: string) => void;
  pathname: string;
  onNavigate?: () => void;
  onNewList: () => void;
  onNewNote: (place: { folderId?: string; parentId?: string }) => void;
  onNewTable: () => void;
  onEdit: () => void;
}) {
  const sortable = useSortable({ id: `f:${folder.id}` });
  const notesOn = useFeature("notes");
  const tablesOn = useFeature("tables");
  const drop = useDroppable({ id: `cf:${folder.id}` });
  const open = !collapsed.has(folder.id);
  const total = folder.lists.reduce((n, l) => n + l.openCount + l.doneCount, 0);
  const done = folder.lists.reduce((n, l) => n + l.doneCount, 0);

  return (
    <li ref={sortable.setNodeRef} style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }} className={cn(sortable.isDragging && "opacity-40")}>
      <div ref={drop.setNodeRef} className={cn("group/row flex items-center gap-1 rounded-lg pr-1 text-sm", mobile ? "min-h-11" : "py-1", drop.isOver && "bg-accent/10 ring-1 ring-accent/40")}>
        <button onClick={() => toggle(folder.id)} aria-expanded={open} aria-label={open ? `Collapse ${folder.name}` : `Expand ${folder.name}`} className={cn("rounded text-muted hover:text-foreground", mobile ? "p-2" : "p-0.5")}>
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </button>
        <button onClick={() => toggle(folder.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-muted hover:text-foreground">
          <span className="text-base leading-none" style={folder.color ? { filter: `drop-shadow(0 0 0 ${folder.color})` } : undefined} aria-hidden>
            {folder.emoji}
          </span>
          <span className="truncate">{folder.name}</span>
          {total > 0 && <ProgressRing value={done / total} size={14} stroke={2} color={folder.color ?? undefined} />}
        </button>
        <button onClick={onEdit} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`Edit folder ${folder.name}`}>
          <Pencil className="size-3.5" />
        </button>
        {notesOn && (
            <button onClick={() => onNewNote({ folderId: folder.id })} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New note in ${folder.name}`}>
            <FilePlus className="size-3.5" />
          </button>
        )}
        {tablesOn && (
          <button onClick={() => onNewTable()} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New table in ${folder.name}`}>
            <Table2 className="size-3.5" />
          </button>
        )}
        <button onClick={onNewList} className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")} aria-label={`New list in ${folder.name}`}>
          <Plus className="size-3.5" />
        </button>
        <Grip listeners={sortable.listeners} attributes={sortable.attributes} label={`Drag to move ${folder.name}`} mobile={mobile} />
      </div>
      {open && (
        <div className="ml-3 border-l border-border pl-1">
          <SortableContext items={folder.lists.map((l) => `l:${l.id}`)} strategy={verticalListSortingStrategy}>
            <ul>
              {folder.lists.map((list) => (
                <ListRow key={list.id} list={list} mobile={mobile} pathname={pathname} onNavigate={onNavigate} />
              ))}
            </ul>
          </SortableContext>
          <NoteRows space={space} notes={notesIn(space, folder.id)} mobile={mobile} collapsed={collapsed} toggle={toggle} pathname={pathname} onNavigate={onNavigate} onNewNote={onNewNote} />
          <TableRows tables={tablesIn(space, folder.id)} mobile={mobile} pathname={pathname} onNavigate={onNavigate} />
          {folder.lists.length === 0 && notesIn(space, folder.id).length === 0 && (
            <button onClick={onNewList} className="px-2 py-1 text-xs text-muted hover:text-foreground">
              + Add a list
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function ListRow({ list, mobile, pathname, onNavigate }: { list: ListSummaryDTO; mobile?: boolean; pathname: string; onNavigate?: () => void }) {
  const sortable = useSortable({ id: `l:${list.id}` });
  const updateTask = useUpdateTask();
  const [taskOver, setTaskOver] = useState(false);
  const active = pathname === `/lists/${list.id}`;
  const progress = listProgress(list);

  // A task row dragged from any task list can be dropped here to move it into this list.
  const acceptsTask = (e: DragEvent) => e.dataTransfer.types.includes(TASK_DRAG_TYPE);
  const onDrop = (e: DragEvent) => {
    const id = e.dataTransfer.getData(TASK_DRAG_TYPE);
    setTaskOver(false);
    if (!id) return;
    e.preventDefault();
    updateTask.mutate({ id, patch: { projectId: list.id } });
  };

  return (
    <li ref={sortable.setNodeRef} style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }} className={cn(sortable.isDragging && "opacity-40")}>
      <div
        className={cn("group/row flex items-center gap-1 rounded-lg pr-1 text-sm", mobile ? "min-h-11" : "py-1", active && "bg-accent/10", taskOver && "bg-accent/15 ring-2 ring-accent/50")}
        onDragOver={(e) => {
          if (!acceptsTask(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setTaskOver(true);
        }}
        onDragLeave={() => setTaskOver(false)}
        onDrop={onDrop}
      >
        <Link href={`/lists/${list.id}`} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn("flex min-w-0 flex-1 items-center gap-2 pl-2", active ? "font-medium text-accent" : "text-muted hover:text-foreground")}>
          <ItemIcon emoji={list.emoji} color={list.color} size="sm" />
          <span className="truncate">{list.name}</span>
          <span className="ml-auto flex items-center gap-1.5 text-[11px] tabular-nums text-muted">
            {list.openCount > 0 && <span>{list.openCount}</span>}
            <ProgressRing value={progress} size={14} stroke={2} color={list.color} />
          </span>
        </Link>
        <Grip listeners={sortable.listeners} attributes={sortable.attributes} label={`Drag to move ${list.name}`} mobile={mobile} />
      </div>
    </li>
  );
}

type NoteRowProps = {
  space: SpaceDTO;
  mobile?: boolean;
  collapsed: Set<string>;
  toggle: (id: string) => void;
  pathname: string;
  onNavigate?: () => void;
  onNewNote: (place: { folderId?: string; parentId?: string }) => void;
};

/** One level of notes (sortable among themselves); each can open up to show its sub-pages. */
function NoteRows({ notes, ...props }: NoteRowProps & { notes: NoteSummaryDTO[] }) {
  if (!notes.length) return null;
  return (
    <SortableContext items={notes.map((n) => `n:${n.id}`)} strategy={verticalListSortingStrategy}>
      <ul>
        {notes.map((note) => (
          <NoteRow key={note.id} note={note} {...props} />
        ))}
      </ul>
    </SortableContext>
  );
}

function NoteRow({ note, space, mobile, collapsed, toggle, pathname, onNavigate, onNewNote }: NoteRowProps & { note: NoteSummaryDTO }) {
  const sortable = useSortable({ id: `n:${note.id}` });
  const { data: me } = useMe();
  const trash = useTrashNote();
  const router = useRouter();
  const remove = () => {
    // Viewing it (or one of its sub-pages)? Step out to where it lived.
    const openId = pathname.startsWith("/notes/") ? pathname.slice("/notes/".length) : null;
    if (openId && notePath(space, openId).some((n) => n.id === note.id)) router.push(note.parentId ? `/notes/${note.parentId}` : `/spaces/${space.id}`);
    trash.mutate({ id: note.id, title: noteTitle(note) });
  };
  const active = pathname === `/notes/${note.id}`;
  const children = subpagesOf(space, note.id);
  // Sub-pages start folded, unlike spaces and folders.
  const open = children.length > 0 && collapsed.has(`open:${note.id}`);
  const title = noteTitle(note);

  return (
    <li ref={sortable.setNodeRef} style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }} className={cn(sortable.isDragging && "opacity-40")}>
      <div className={cn("group/row flex items-center gap-1 rounded-lg pr-1 text-sm", mobile ? "min-h-11" : "py-1", active && "bg-accent/10")}>
        {children.length > 0 ? (
          <button onClick={() => toggle(`open:${note.id}`)} aria-expanded={open} aria-label={open ? `Hide sub-pages of ${title}` : `Show sub-pages of ${title}`} className={cn("rounded text-muted hover:text-foreground", mobile ? "p-2" : "p-0.5")}>
            <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          </button>
        ) : (
          <span className={mobile ? "w-[34px]" : "w-[18px]"} aria-hidden />
        )}
        <Link href={`/notes/${note.id}`} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn("flex min-w-0 flex-1 items-center gap-2", active ? "font-medium text-accent" : "text-muted hover:text-foreground")}>
          {note.emoji ? <span className="shrink-0 text-sm leading-none">{note.emoji}</span> : <FileText className="size-3.5 shrink-0" />}
          <span className={cn("truncate", !note.title.trim() && "italic")}>{title}</span>
        </Link>
        {canAddSubpage(space, note.id) && (
          <button
            onClick={() => {
              if (!open && children.length) toggle(`open:${note.id}`);
              onNewNote({ parentId: note.id });
            }}
            className={cn("rounded text-muted hover:bg-foreground/5 hover:text-foreground", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")}
            aria-label={`New sub-page in ${title}`}
          >
            <Plus className="size-3.5" />
          </button>
        )}
        {canDeleteNote(me, note) && (
          <button
            onClick={remove}
            className={cn("rounded text-muted hover:bg-danger/10 hover:text-danger", mobile ? "p-1.5" : "p-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")}
            aria-label={`Delete ${title}`}
            title="Delete (moves to Trash)"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
        <Grip listeners={sortable.listeners} attributes={sortable.attributes} label={`Drag to move ${title}`} mobile={mobile} />
      </div>
      {open && (
        <div className="ml-3 border-l border-border pl-1">
          <NoteRows space={space} notes={children} mobile={mobile} collapsed={collapsed} toggle={toggle} pathname={pathname} onNavigate={onNavigate} onNewNote={onNewNote} />
        </div>
      )}
    </li>
  );
}

const tablesIn = (space: SpaceDTO, folderId: string | null) => space.tables.filter((t) => t.folderId === folderId).sort((a, b) => a.position - b.position);

/** Tables in a space or folder (they're moved from their own page, not by dragging here). */
function TableRows({ tables, mobile, pathname, onNavigate }: { tables: TableSummaryDTO[]; mobile?: boolean; pathname: string; onNavigate?: () => void }) {
  if (!tables.length) return null;
  return (
    <ul>
      {tables.map((t) => {
        const active = pathname === `/tables/${t.id}`;
        return (
          <li key={t.id}>
            <Link
              href={`/tables/${t.id}`}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn("flex items-center gap-2 rounded-lg pl-[22px] pr-1 text-sm", mobile ? "min-h-11" : "py-1", active ? "bg-accent/10 font-medium text-accent" : "text-muted hover:text-foreground")}
            >
              {t.emoji ? <span className="shrink-0 text-sm leading-none">{t.emoji}</span> : <Table2 className="size-3.5 shrink-0" />}
              <span className={cn("truncate", !t.name.trim() && "italic")}>{tableName(t)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
