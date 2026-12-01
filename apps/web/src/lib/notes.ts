"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { NOTE_MAX_DEPTH, type CreateNoteInput, type MeDTO, type NoteDTO, type NoteSearchHitDTO, type NoteSummaryDTO, type SpaceDTO, type UpdateNoteInput } from "@orbit/shared";
import { api } from "./api";
import { useFeature } from "./company";
import { spaceKeys } from "./spaces";
import { showUndo } from "./undo";

export const noteKeys = {
  note: (id: string) => ["notes", id] as const,
  search: (q: string) => ["notes", "search", q] as const,
  archived: ["notes", "archived"] as const,
};

/** A collision-safe id made in the browser, so a new note opens before the server answers. */
export const newId = () => "n" + crypto.randomUUID().replace(/-/g, "");

/** Notes being created right now: the editor waits for these before joining the live session. */
const creating = new Map<string, Promise<unknown>>();
/** Resolves once a note being created exists (or creating it failed: callers then get the API's answer themselves). */
export const whenCreated = (id: string) => (creating.get(id) ?? Promise.resolve()).then(
  () => {},
  () => {},
);

export function useNote(id: string) {
  return useQuery({
    queryKey: noteKeys.note(id),
    // A note opened the instant it was created: ask for it only once it exists, or the answer is "not found".
    queryFn: async () => {
      await creating.get(id)?.catch((e: Error) => {
        throw new Error(`Creating it failed: ${e.message}`);
      });
      return api<{ note: NoteDTO }>(`/notes/${id}`).then((r) => r.note);
    },
  });
}

export function useNoteSearch(q: string) {
  return useQuery({
    queryKey: noteKeys.search(q),
    queryFn: () => api<{ notes: NoteSearchHitDTO[] }>(`/notes?q=${encodeURIComponent(q)}&limit=8`).then((r) => r.notes),
    enabled: useFeature("notes") && q.length >= 2,
  });
}

/** A space's Trash: deleted notes, newest first. */
export function useTrash(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...noteKeys.archived, spaceId],
    queryFn: () => api<{ notes: NoteSearchHitDTO[] }>(`/notes?archived=true&spaceId=${spaceId}&limit=50`).then((r) => r.notes),
    enabled,
  });
}

/** Its creator, or an admin/manager, can delete a note. */
export const canDeleteNote = (me: Pick<MeDTO, "id" | "role"> | undefined, note: Pick<NoteSummaryDTO, "createdById">) => !!me && (me.role !== "MEMBER" || note.createdById === me.id);

function patchTreeNote(qc: QueryClient, id: string, patch: (n: NoteSummaryDTO) => NoteSummaryDTO | null) {
  qc.setQueryData<SpaceDTO[]>(spaceKeys.tree, (spaces) =>
    spaces?.map((s) => ({
      ...s,
      notes: s.notes.flatMap((n) => (n.id === id ? (patch(n) ?? []) : [n])),
    })),
  );
}

/** Creates a note and returns its id right away; the tree and the note page show it immediately. */
export function useCreateNote() {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: (input: CreateNoteInput & { id: string }) => api<{ note: NoteDTO }>("/notes", { method: "POST", json: input }).then((r) => r.note),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: spaceKeys.tree });
      const spaces = qc.getQueryData<SpaceDTO[]>(spaceKeys.tree) ?? [];
      const parent = input.parentId ? spaces.flatMap((s) => s.notes).find((n) => n.id === input.parentId) : undefined;
      const spaceId = parent?.spaceId ?? input.spaceId ?? spaces.find((s) => s.folders.some((f) => f.id === input.folderId))?.id;
      if (!spaceId) return;
      const me = qc.getQueryData<MeDTO>(["me"]);
      const now = new Date().toISOString();
      const temp: NoteDTO = {
        id: input.id,
        title: input.title ?? "",
        emoji: input.emoji ?? null,
        color: input.color ?? null,
        spaceId,
        folderId: parent ? null : (input.folderId ?? null),
        parentId: input.parentId ?? null,
        position: Number.MAX_SAFE_INTEGER,
        updatedAt: now,
        createdAt: now,
        createdBy: me ? { id: me.id, name: me.name } : null,
        createdById: me?.id ?? null,
        updatedBy: null,
        archivedAt: null,
      };
      qc.setQueryData(noteKeys.note(input.id), temp);
      qc.setQueryData<SpaceDTO[]>(spaceKeys.tree, (list) => list?.map((s) => (s.id === spaceId ? { ...s, notes: [...s.notes, temp] } : s)));
    },
    onSuccess: (note) => qc.setQueryData(noteKeys.note(note.id), note),
    onError: (_e, input) => qc.removeQueries({ queryKey: noteKeys.note(input.id) }),
    onSettled: (_n, _e, input) => {
      creating.delete(input.id);
      qc.invalidateQueries({ queryKey: spaceKeys.tree });
    },
  });
  return {
    ...mutation,
    create: (input: CreateNoteInput) => {
      const id = newId();
      const created = mutation.mutateAsync({ ...input, id });
      created.catch(() => {}); // failures are shown by the note page (useNote rethrows them)
      creating.set(id, created);
      return id;
    },
  };
}

export function useUpdateNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateNoteInput }) =>
      whenCreated(id)
        .then(() =>
          api<{ note: NoteDTO }>(`/notes/${id}`, {
            method: "PATCH",
            json: patch,
          }),
        )
        .then((r) => r.note),
    onMutate: ({ id, patch }) => {
      // Title/emoji/color/position show instantly; moves are confirmed by the server (it decides the space).
      const look = {
        title: patch.title,
        emoji: patch.emoji,
        color: patch.color,
        position: patch.position,
      };
      const defined = Object.fromEntries(Object.entries(look).filter(([, v]) => v !== undefined));
      qc.setQueryData<NoteDTO>(noteKeys.note(id), (n) => n && { ...n, ...defined });
      patchTreeNote(qc, id, (n) => ({ ...n, ...defined }));
    },
    onSuccess: (note) => qc.setQueryData(noteKeys.note(note.id), note),
    onSettled: () => qc.invalidateQueries({ queryKey: spaceKeys.tree }),
  });
}

/** Delete = move to the space's Trash (with its sub-pages), with an Undo right after. */
export function useTrashNote() {
  const qc = useQueryClient();
  const refresh = (id: string) => {
    qc.invalidateQueries({ queryKey: spaceKeys.tree });
    qc.invalidateQueries({ queryKey: noteKeys.note(id) });
    qc.invalidateQueries({ queryKey: noteKeys.archived });
  };
  return useMutation({
    mutationFn: ({ id }: { id: string; title: string }) => api<void>(`/notes/${id}/archive`, { method: "POST" }),
    onMutate: ({ id }) => {
      // It and its sub-pages leave the tree right away.
      const notes = qc.getQueryData<SpaceDTO[]>(spaceKeys.tree)?.flatMap((s) => s.notes) ?? [];
      const gone = new Set([id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const n of notes) {
          if (n.parentId && gone.has(n.parentId) && !gone.has(n.id)) {
            gone.add(n.id);
            grew = true;
          }
        }
      }
      qc.setQueryData<SpaceDTO[]>(spaceKeys.tree, (spaces) => spaces?.map((s) => ({ ...s, notes: s.notes.filter((n) => !gone.has(n.id)) })));
    },
    onSuccess: (_r, { id, title }) =>
      showUndo(`Moved “${title}” to Trash`, () => {
        api(`/notes/${id}/restore`, { method: "POST" }).finally(() => refresh(id));
      }),
    onSettled: (_r, _e, { id }) => refresh(id),
  });
}

export function useRestoreNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ note: NoteDTO }>(`/notes/${id}/restore`, { method: "POST" }).then((r) => r.note),
    onSuccess: (note) => qc.setQueryData(noteKeys.note(note.id), note),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: spaceKeys.tree });
      qc.invalidateQueries({ queryKey: noteKeys.archived });
    },
  });
}

export function useDeleteNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/notes/${id}`, { method: "DELETE" }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: spaceKeys.tree });
      qc.invalidateQueries({ queryKey: noteKeys.archived });
    },
  });
}

// ── Tree helpers ─────────────────────────────────────────────────────────────

const byPosition = (a: NoteSummaryDTO, b: NoteSummaryDTO) => a.position - b.position;

/** Top-level notes of a space (folderId null) or folder, in order. */
export const notesIn = (space: SpaceDTO, folderId: string | null) => space.notes.filter((n) => !n.parentId && n.folderId === folderId).sort(byPosition);
export const subpagesOf = (space: SpaceDTO, noteId: string) => space.notes.filter((n) => n.parentId === noteId).sort(byPosition);

export function findNote(spaces: SpaceDTO[], id: string) {
  for (const space of spaces) {
    const note = space.notes.find((n) => n.id === id);
    if (note) return { space, note };
  }
  return null;
}

/** Root first: the note's parents up to the top, then itself. */
export function notePath(space: SpaceDTO, id: string): NoteSummaryDTO[] {
  const path: NoteSummaryDTO[] = [];
  for (let n = space.notes.find((x) => x.id === id); n; n = n.parentId ? space.notes.find((x) => x.id === n!.parentId) : undefined) path.unshift(n);
  return path;
}

export const canAddSubpage = (space: SpaceDTO, id: string) => notePath(space, id).length < NOTE_MAX_DEPTH;
