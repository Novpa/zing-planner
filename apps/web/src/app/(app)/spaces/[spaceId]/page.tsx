"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ChevronLeft, FilePlus, FileUp, FolderPlus, Lock, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import type { FolderDTO, SpaceDTO } from "@orbit/shared";
import { spaceCounts, useSpaces } from "@/lib/spaces";
import { notesIn, subpagesOf, useCreateNote } from "@/lib/notes";
import { useFeature } from "@/lib/company";
import { useUsers } from "@/lib/users";
import { Avatar, Button } from "@/components/ui";
import { ListCard, NewCard, NoteCard, TableCard } from "@/components/spaces/cards";
import { ImportDialog } from "@/components/tables/import-dialog";
import { useCreateTable } from "@/lib/tables";
import { ItemDialog, type ItemDialogState } from "@/components/spaces/item-dialog";
import { ProgressRing } from "@/components/spaces/ui";
import { SpacePageSkeleton } from "@/components/skeletons";
import { TrashDialog } from "@/components/notes/trash-dialog";

export default function SpacePage() {
  const { spaceId } = useParams<{ spaceId: string }>();
  const { data: spaces, isLoading } = useSpaces();
  const { data: users = [] } = useUsers();
  const [dialog, setDialog] = useState<ItemDialogState | null>(null);
  const router = useRouter();
  const createNote = useCreateNote();
  const notesOn = useFeature("notes");
  const tablesOn = useFeature("tables");
  const createTable = useCreateTable();
  const [importing, setImporting] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const space = spaces?.find((s) => s.id === spaceId);

  if (isLoading) return <SpacePageSkeleton />;
  if (!space) {
    return (
      <div className="mx-auto max-w-md space-y-2 py-16 text-center">
        <h1 className="text-lg font-semibold">Space not found</h1>
        <p className="text-sm text-muted">It may be private, or it was deleted.</p>
        <Link href="/spaces" className="text-sm text-accent hover:underline">
          All spaces
        </Link>
      </div>
    );
  }

  const { open, done } = spaceCounts(space);
  const total = open + done;
  const members = space.isPrivate ? users.filter((u) => space.memberIds.includes(u.id)) : [];
  const newList = (folderId: string | null) => setDialog({ kind: "list", mode: "create", spaceId: space.id, folderId });
  const newNote = (folderId: string | null) => router.push(`/notes/${createNote.create({ spaceId: space.id, folderId })}`);
  const newTable = (folderId: string | null) => router.push(`/tables/${createTable.create({ spaceId: space.id, folderId })}`);

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/spaces" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ChevronLeft className="size-4" /> Spaces
      </Link>

      <header className="relative mb-8 overflow-hidden rounded-3xl border border-border p-6" style={{ background: `linear-gradient(135deg, ${space.color}33, ${space.color}08 60%, transparent)` }}>
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-2xl text-4xl shadow-sm" style={{ background: `${space.color}26` }} aria-hidden>
            {space.emoji}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2 text-2xl font-semibold">
              <span className="truncate">{space.name}</span>
              {space.isPrivate && (
                <span className="inline-flex items-center gap-1 rounded-full bg-foreground/10 px-2 py-0.5 text-xs font-medium">
                  <Lock className="size-3" /> Private
                </span>
              )}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex items-center gap-1.5">
                <ProgressRing value={total ? done / total : null} size={18} stroke={2.5} color={space.color} />
                {total ? `${open} to do · ${done} done` : "No tasks yet"}
              </span>
              {members.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="flex -space-x-1.5">
                    {members.slice(0, 6).map((m) => (
                      <span key={m.id} className="rounded-full ring-2 ring-surface">
                        <Avatar name={m.name} color={m.avatarColor} size={20} />
                      </span>
                    ))}
                  </span>
                  {members.length} member{members.length === 1 ? "" : "s"}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-11 md:h-9" onClick={() => setDialog({ kind: "space", mode: "edit", space })}>
              <Pencil className="size-4" /> Edit
            </Button>
            <Button variant="outline" className="h-11 md:h-9" onClick={() => setDialog({ kind: "folder", mode: "create", spaceId: space.id })}>
              <FolderPlus className="size-4" /> Folder
            </Button>
            {notesOn && (
              <Button variant="outline" className="h-11 md:h-9" onClick={() => newNote(null)}>
                <FilePlus className="size-4" /> Note
              </Button>
            )}
            {tablesOn && (
              <Button variant="outline" className="h-11 md:h-9" onClick={() => newTable(null)}>
                <Table2 className="size-4" /> Table
              </Button>
            )}
            <Button className="h-11 md:h-9" onClick={() => newList(null)}>
              <Plus className="size-4" /> List
            </Button>
          </div>
        </div>
      </header>

      <section className="mb-8">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {space.lists.map((l) => (
            <ListCard key={l.id} list={l} />
          ))}
          <NewCard label="New list" onClick={() => newList(null)} />
        </div>
      </section>

      {notesOn && <NotesSection space={space} folderId={null} onNew={() => newNote(null)} />}
      {tablesOn && <TablesSection space={space} folderId={null} onNew={() => newTable(null)} onImport={() => setImporting(true)} />}

      {space.folders.map((folder) => (
        <FolderSection key={folder.id} space={space} folder={folder} onEdit={() => setDialog({ kind: "folder", mode: "edit", folder })} onNewList={() => newList(folder.id)} onNewNote={() => newNote(folder.id)} />
      ))}

      {(notesOn || tablesOn) && (
        <button onClick={() => setTrashOpen(true)} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground">
          <Trash2 className="size-4" /> Trash
        </button>
      )}
      {importing && (
        <ImportDialog
          target={{ kind: "new", spaceId: space.id }}
          people={new Map(users.map((u) => [u.id, { name: u.name, email: u.email, avatarColor: u.avatarColor }]))}
          onClose={() => setImporting(false)}
        />
      )}
      {trashOpen && <TrashDialog spaceId={space.id} spaceName={space.name} onClose={() => setTrashOpen(false)} />}

      {dialog && (
        <ItemDialog
          state={dialog}
          onClose={() => setDialog(null)}
          onSaved={(id) => dialog.kind === "list" && dialog.mode === "create" && router.push(`/lists/${id}`)}
          onDeleted={() => dialog.kind === "space" && router.push("/spaces")}
        />
      )}
    </div>
  );
}

/** Notes at the top level of a space or folder (sub-pages show on their parent's card). */
function NotesSection({ space, folderId, onNew, heading = true }: { space: SpaceDTO; folderId: string | null; onNew: () => void; heading?: boolean }) {
  const notes = notesIn(space, folderId);
  if (!notes.length && folderId) return null;
  return (
    <section className="mb-8">
      {heading && <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">Notes</h2>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {notes.map((n) => (
          <NoteCard key={n.id} note={n} subpages={subpagesOf(space, n.id).length} />
        ))}
        <NewCard label="New note" onClick={onNew} />
      </div>
    </section>
  );
}

function TablesSection({ space, folderId, onNew, onImport }: { space: SpaceDTO; folderId: string | null; onNew?: () => void; onImport?: () => void }) {
  const tables = space.tables.filter((t) => t.folderId === folderId).sort((a, b) => a.position - b.position);
  if (!tables.length && folderId) return null;
  return (
    <section className="mb-8">
      {!folderId && <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">Tables</h2>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => (
          <TableCard key={t.id} table={t} />
        ))}
        {onNew && <NewCard label="New table" onClick={onNew} />}
        {onImport && (
          <button
            onClick={onImport}
            className="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-sm text-muted transition-colors hover:border-accent hover:text-accent"
          >
            <FileUp className="size-5" /> Table from a CSV file
          </button>
        )}
      </div>
    </section>
  );
}

function FolderSection({ space, folder, onEdit, onNewList, onNewNote }: { space: SpaceDTO; folder: FolderDTO; onEdit: () => void; onNewList: () => void; onNewNote: () => void }) {
  const total = folder.lists.reduce((n, l) => n + l.openCount + l.doneCount, 0);
  const done = folder.lists.reduce((n, l) => n + l.doneCount, 0);
  const notesOn = useFeature("notes");
  const tablesOn = useFeature("tables");
  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center gap-2">
        <span className="text-xl" aria-hidden>
          {folder.emoji}
        </span>
        <h2 className="text-lg font-semibold" style={folder.color ? { color: folder.color } : undefined}>
          {folder.name}
        </h2>
        {total > 0 && <ProgressRing value={done / total} size={16} stroke={2.5} color={folder.color ?? undefined} />}
        <span className="text-sm text-muted">{folder.lists.length} list{folder.lists.length === 1 ? "" : "s"}</span>
        <button onClick={onEdit} className="ml-1 rounded p-1 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label={`Edit folder ${folder.name}`}>
          <Pencil className="size-3.5" />
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {folder.lists.map((l) => (
          <ListCard key={l.id} list={l} />
        ))}
        <NewCard label={`New list in ${folder.name}`} onClick={onNewList} />
      </div>
      {notesOn && (
        <div className="mt-4">
          <NotesSection space={space} folderId={folder.id} onNew={onNewNote} heading={false} />
        </div>
      )}
      {tablesOn && <TablesSection space={space} folderId={folder.id} />}
    </section>
  );
}
