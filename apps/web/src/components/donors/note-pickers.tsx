"use client";

import { noteTitle, type SpaceDTO } from "@orbit/shared";
import { useSpaces } from "@/lib/spaces";

const notesBySpace = (spaces: SpaceDTO[], skip: string[]) =>
  spaces.map((s) => ({ space: s, notes: s.notes.filter((n) => !skip.includes(n.id)) })).filter((g) => g.notes.length);

/** One note (or none), grouped by space. */
export function NoteSelect({ value, onChange, id, skip = [], none }: { value: string | null; onChange: (id: string | null) => void; id?: string; skip?: string[]; none: string }) {
  const { data: spaces = [] } = useSpaces();
  return (
    <select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
      <option value="">{none}</option>
      {notesBySpace(spaces, skip).map(({ space, notes }) => (
        <optgroup key={space.id} label={`${space.emoji} ${space.name}`}>
          {notes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.emoji ?? "📄"} {noteTitle(n)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Several notes, as a scrolling checklist grouped by space. */
export function NoteChecklist({ value, onChange, skip = [], max = 10 }: { value: string[]; onChange: (ids: string[]) => void; skip?: string[]; max?: number }) {
  const { data: spaces = [] } = useSpaces();
  const groups = notesBySpace(spaces, skip);
  if (!groups.length) return <p className="text-sm text-muted">No notes yet.</p>;
  return (
    <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-border p-2 text-sm">
      {groups.map(({ space, notes }) => (
        <fieldset key={space.id}>
          <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-muted">
            {space.emoji} {space.name}
          </legend>
          {notes.map((n) => {
            const on = value.includes(n.id);
            return (
              <label key={n.id} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-foreground/5">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--accent)]"
                  checked={on}
                  disabled={!on && value.length >= max}
                  onChange={() => onChange(on ? value.filter((v) => v !== n.id) : [...value, n.id])}
                />
                <span className="truncate">
                  {n.emoji ?? "📄"} {noteTitle(n)}
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}
