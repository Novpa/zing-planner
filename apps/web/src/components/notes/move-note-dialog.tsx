"use client";

import { useMemo, useState } from "react";
import { NOTE_MAX_DEPTH, noteTitle, type NoteSummaryDTO } from "@orbit/shared";
import { useSpaces } from "@/lib/spaces";
import { notePath, useUpdateNote } from "@/lib/notes";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui";

type Target = {
  key: string;
  label: string;
  depth: number;
  place: {
    spaceId?: string;
    folderId?: string | null;
    parentId?: string | null;
  };
};

/** Pick where a note goes: a space, a folder, or under another note (as a sub-page). */
export function MoveNoteDialog({ note, onClose }: { note: NoteSummaryDTO; onClose: () => void }) {
  const { data: spaces = [] } = useSpaces();
  const update = useUpdateNote();
  const [choice, setChoice] = useState<string | null>(null);

  const targets = useMemo(() => {
    // The note's own subtree can't host it, and the result can't get deeper than the limit.
    const below = new Set<string>([note.id]);
    const all = spaces.flatMap((s) => s.notes);
    for (let grew = true; grew;) {
      grew = false;
      for (const n of all) {
        if (n.parentId && below.has(n.parentId) && !below.has(n.id)) {
          below.add(n.id);
          grew = true;
        }
      }
    }
    const height = (id: string): number => 1 + Math.max(0, ...all.filter((n) => n.parentId === id).map((n) => height(n.id)));
    const ownHeight = height(note.id);

    const out: Target[] = [];
    for (const space of spaces) {
      out.push({
        key: `s:${space.id}`,
        label: `${space.emoji} ${space.name}`,
        depth: 0,
        place: { spaceId: space.id, folderId: null, parentId: null },
      });
      for (const folder of space.folders) {
        out.push({
          key: `f:${folder.id}`,
          label: `${folder.emoji} ${folder.name}`,
          depth: 1,
          place: { spaceId: space.id, folderId: folder.id, parentId: null },
        });
      }
      for (const n of space.notes) {
        if (below.has(n.id) || notePath(space, n.id).length + ownHeight > NOTE_MAX_DEPTH) continue;
        out.push({
          key: `n:${n.id}`,
          label: `${n.emoji ?? "📄"} ${notePath(space, n.id).map(noteTitle).join(" › ")}`,
          depth: 1,
          place: { parentId: n.id },
        });
      }
    }
    return out;
  }, [spaces, note.id]);

  const current = note.parentId ? `n:${note.parentId}` : note.folderId ? `f:${note.folderId}` : `s:${note.spaceId}`;
  const selected = targets.find((t) => t.key === (choice ?? current));

  return (
    <Modal title={`Move “${noteTitle(note)}”`} onClose={onClose} className="max-w-md">
      <div className="px-4 pb-4 pt-3">
        <ul className="max-h-80 space-y-0.5 overflow-y-auto" role="listbox" aria-label="Destination">
          {targets.map((t) => (
            <li key={t.key}>
              <button
                role="option"
                aria-selected={selected?.key === t.key}
                onClick={() => setChoice(t.key)}
                className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-foreground/5 aria-selected:bg-accent/10 aria-selected:text-accent"
                style={{ paddingLeft: 10 + t.depth * 16 }}
              >
                <span className="truncate">{t.label}</span>
                {t.key === current && <span className="ml-auto shrink-0 text-xs text-muted">current</span>}
              </button>
            </li>
          ))}
        </ul>
        {update.error && <p className="mt-2 text-sm text-danger">{update.error.message}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!selected || selected.key === current || update.isPending}
            onClick={() => selected && update.mutate({ id: note.id, patch: selected.place }, { onSuccess: onClose })}
          >
            Move here
          </Button>
        </div>
      </div>
    </Modal>
  );
}
