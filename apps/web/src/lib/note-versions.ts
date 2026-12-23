"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NoteDTO, NoteVersionDetailDTO, NoteVersionDTO } from "@orbit/shared";
import { api } from "./api";
import { noteKeys } from "./notes";

const versionKeys = {
  list: (noteId: string) => ["notes", noteId, "versions"] as const,
  one: (noteId: string, id: string) => ["notes", noteId, "versions", id] as const,
};

/** A note's saved versions, newest first. */
export function useNoteVersions(noteId: string) {
  return useQuery({
    queryKey: versionKeys.list(noteId),
    queryFn: () => api<{ versions: NoteVersionDTO[] }>(`/notes/${noteId}/versions`).then((r) => r.versions),
    refetchOnMount: "always",
  });
}

export function useNoteVersion(noteId: string, id: string | null) {
  return useQuery({
    queryKey: versionKeys.one(noteId, id ?? ""),
    queryFn: () => api<{ version: NoteVersionDetailDTO }>(`/notes/${noteId}/versions/${id}`).then((r) => r.version),
    enabled: !!id,
  });
}

/** Puts a version back (the note's current content is kept as a version first, on the server). */
export function useRestoreVersion(noteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ note: NoteDTO }>(`/notes/${noteId}/versions/${id}/restore`, { method: "POST" }).then((r) => r.note),
    onSuccess: (note) => {
      qc.setQueryData(noteKeys.note(noteId), note);
      void qc.invalidateQueries({ queryKey: ["notes", noteId, "versions"] });
    },
  });
}

/** How a version is labelled in History. */
export function versionLabel(v: Pick<NoteVersionDTO, "reason" | "createdBy">) {
  const who = v.createdBy?.name ?? "someone";
  switch (v.reason) {
    case "before-restore":
      return `Before ${who} restored an older version`;
    case "before-zing":
      return "Before Zing's update";
    case "zing":
      return `Zing's update (approved by ${who})`;
    default:
      return `Edited by ${who}`;
  }
}
