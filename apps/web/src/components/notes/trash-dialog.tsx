"use client";

import { useState } from "react";
import { ArchiveRestore, FileText, Table2, Trash2 } from "lucide-react";
import { noteTitle, tableName, type NoteSearchHitDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useDeleteNote, useRestoreNote, useTrash } from "@/lib/notes";
import { useArchivedTables, useDeleteTable, useRestoreTable } from "@/lib/tables";
import { useFeature } from "@/lib/company";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui";

/** Deleted notes and tables in a space: restore them (notes with their sub-pages), or, for admins, delete them for good. */
export function TrashDialog({ spaceId, spaceName, onClose }: { spaceId: string; spaceName: string; onClose: () => void }) {
  const notesOn = useFeature("notes");
  const tablesOn = useFeature("tables");
  const { data: notes = [], isLoading } = useTrash(spaceId, notesOn);
  const { data: tables = [] } = useArchivedTables(spaceId, tablesOn);
  const restoreTable = useRestoreTable();
  const removeTable = useDeleteTable();
  const { data: me } = useMe();
  const restore = useRestoreNote();
  const remove = useDeleteNote();
  const [confirm, setConfirm] = useState<string | null>(null);

  // Sub-pages deleted together with their page come back with it, so only list the top of each deleted group.
  const ids = new Set(notes.map((n) => n.id));
  const roots = notes.filter((n) => !n.parentId || !ids.has(n.parentId));
  const below = (id: string): number => notes.filter((n) => n.parentId === id).reduce((sum, n) => sum + 1 + below(n.id), 0);

  return (
    <Modal title={`Trash · ${spaceName}`} onClose={onClose} className="max-w-lg">
      <div className="px-4 pb-4 pt-3">
        {isLoading ? (
          <div className="h-12 animate-pulse rounded-lg bg-foreground/5" />
        ) : !roots.length && !tables.length ? (
          <p className="py-8 text-center text-sm text-muted">Nothing in the Trash.</p>
        ) : (
          <ul className="max-h-96 divide-y divide-border overflow-y-auto">
            {tables.map((t) => (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <span className="grid size-8 shrink-0 place-items-center text-lg" aria-hidden>
                  {t.emoji ?? <Table2 className="size-4 text-muted" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{tableName(t)}</span>
                  <span className="block truncate text-xs text-muted">Table</span>
                </span>
                <Button variant="outline" className="h-8 shrink-0 px-2.5" disabled={restoreTable.isPending} onClick={() => restoreTable.mutate(t.id)}>
                  <ArchiveRestore className="size-4" /> Restore
                </Button>
                {me?.role === "ADMIN" && (
                  <Button
                    variant="ghost"
                    className="h-8 shrink-0 px-2.5 text-danger"
                    disabled={removeTable.isPending}
                    aria-label={confirm === t.id ? `Confirm: delete ${tableName(t)} forever` : `Delete ${tableName(t)} forever`}
                    onClick={() => (confirm === t.id ? removeTable.mutate(t.id, { onSuccess: () => setConfirm(null) }) : setConfirm(t.id))}
                  >
                    <Trash2 className="size-4" /> {confirm === t.id ? "Sure? Can't be undone" : null}
                  </Button>
                )}
              </li>
            ))}
            {roots.map((n: NoteSearchHitDTO) => {
              const subs = below(n.id);
              return (
                <li key={n.id} className="flex items-center gap-3 py-2.5">
                  <span className="grid size-8 shrink-0 place-items-center text-lg" aria-hidden>
                    {n.emoji ?? <FileText className="size-4 text-muted" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{noteTitle(n)}</span>
                    <span className="block truncate text-xs text-muted">{subs ? `With ${subs} sub-page${subs === 1 ? "" : "s"}` : n.snippet || "Empty"}</span>
                  </span>
                  <Button variant="outline" className="h-8 shrink-0 px-2.5" disabled={restore.isPending} onClick={() => restore.mutate(n.id)}>
                    <ArchiveRestore className="size-4" /> Restore
                  </Button>
                  {me?.role === "ADMIN" && (
                    <Button
                      variant="ghost"
                      className="h-8 shrink-0 px-2.5 text-danger"
                      disabled={remove.isPending}
                      aria-label={confirm === n.id ? `Confirm: delete ${noteTitle(n)} forever` : `Delete ${noteTitle(n)} forever`}
                      onClick={() => (confirm === n.id ? remove.mutate(n.id, { onSuccess: () => setConfirm(null) }) : setConfirm(n.id))}
                    >
                      <Trash2 className="size-4" /> {confirm === n.id ? "Sure? Can't be undone" : null}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Restoring a note brings back its sub-pages too.{me?.role === "ADMIN" ? " Only admins can delete notes and tables forever." : ""}</p>
      </div>
    </Modal>
  );
}
