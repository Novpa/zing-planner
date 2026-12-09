"use client";

import { useState } from "react";
import { Archive, Lock, Trash2 } from "lucide-react";
import type { FolderDTO, ProjectDTO, SpaceDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import {
  useCreateFolder,
  useCreateList,
  useCreateSpace,
  useDeleteFolder,
  useDeleteSpace,
  useSpaces,
  useUpdateFolder,
  useUpdateList,
  useUpdateSpace,
} from "@/lib/spaces";
import { cn } from "@/lib/cn";
import { confirmDialog } from "@/lib/confirm";
import { Avatar, Button, Input, Label } from "@/components/ui";
import { Modal } from "@/components/modal";
import { ColorPicker, EmojiPicker, ITEM_COLORS } from "./ui";

export type ItemDialogState =
  | { kind: "space"; mode: "create" }
  | { kind: "space"; mode: "edit"; space: SpaceDTO }
  | { kind: "folder"; mode: "create"; spaceId: string }
  | { kind: "folder"; mode: "edit"; folder: FolderDTO }
  | { kind: "list"; mode: "create"; spaceId?: string; folderId?: string | null }
  | { kind: "list"; mode: "edit"; list: ProjectDTO };

const TITLES = { space: "space", folder: "folder", list: "list" } as const;
const DEFAULT_EMOJI = { space: "🚀", folder: "📁", list: "📋" } as const;

/** Where a list lives, encoded for a <select>: "s:<spaceId>" (top level) or "f:<folderId>". */
const placeValue = (spaceId: string, folderId: string | null) => (folderId ? `f:${folderId}` : `s:${spaceId}`);

export function ItemDialog({ state, onClose, onSaved, onDeleted }: { state: ItemDialogState; onClose: () => void; onSaved?: (id: string) => void; onDeleted?: () => void }) {
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const { data: spaces = [] } = useSpaces();
  const editing = state.mode === "edit";
  const item = state.mode === "edit" ? (state.kind === "space" ? state.space : state.kind === "folder" ? state.folder : state.list) : null;

  const [name, setName] = useState(item?.name ?? "");
  const [emoji, setEmoji] = useState<string>(item?.emoji ?? (state.kind === "list" ? "" : DEFAULT_EMOJI[state.kind]));
  const [color, setColor] = useState<string | null>(item?.color ?? (state.kind === "folder" ? null : ITEM_COLORS[0]));
  const [description, setDescription] = useState(state.kind === "list" && state.mode === "edit" ? (state.list.description ?? "") : "");
  const [isPrivate, setIsPrivate] = useState(state.kind === "space" && state.mode === "edit" ? state.space.isPrivate : false);
  const [memberIds, setMemberIds] = useState<string[]>(state.kind === "space" && state.mode === "edit" ? state.space.memberIds : []);
  const [place, setPlace] = useState(() => {
    if (state.kind === "list") {
      if (state.mode === "edit") return placeValue(state.list.spaceId, state.list.folderId);
      if (state.folderId) return `f:${state.folderId}`;
      return `s:${state.spaceId ?? spaces[0]?.id ?? ""}`;
    }
    if (state.kind === "folder") return `s:${state.mode === "edit" ? state.folder.spaceId : state.spaceId}`;
    return "";
  });
  const [error, setError] = useState<string | null>(null);

  const createSpace = useCreateSpace();
  const updateSpace = useUpdateSpace();
  const deleteSpace = useDeleteSpace();
  const createFolder = useCreateFolder();
  const updateFolder = useUpdateFolder();
  const deleteFolder = useDeleteFolder();
  const createList = useCreateList();
  const updateList = useUpdateList();
  const busy = [createSpace, updateSpace, deleteSpace, createFolder, updateFolder, deleteFolder, createList, updateList].some((m) => m.isPending);

  const decodePlace = () => {
    const [type, id] = place.split(":");
    return type === "f" ? { spaceId: undefined, folderId: id } : { spaceId: id, folderId: null };
  };

  async function save() {
    setError(null);
    try {
      if (state.kind === "space") {
        const patch = { name, emoji, color: color ?? ITEM_COLORS[0], isPrivate, memberIds: isPrivate ? memberIds : undefined };
        if (state.mode === "create") onSaved?.((await createSpace.mutateAsync(patch)).id);
        else {
          await updateSpace.mutateAsync({ id: state.space.id, patch });
          onSaved?.(state.space.id);
        }
      } else if (state.kind === "folder") {
        const spaceId = place.slice(2);
        if (state.mode === "create") onSaved?.((await createFolder.mutateAsync({ spaceId, name, emoji, color })).folder.id);
        else {
          await updateFolder.mutateAsync({ id: state.folder.id, patch: { name, emoji, color, spaceId } });
          onSaved?.(state.folder.id);
        }
      } else {
        const patch = { name, emoji: emoji || null, color: color ?? ITEM_COLORS[0], description: description || null, ...decodePlace() };
        if (state.mode === "create") onSaved?.((await createList.mutateAsync(patch)).project.id);
        else {
          await updateList.mutateAsync({ id: state.list.id, patch });
          onSaved?.(state.list.id);
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  }

  async function destroy() {
    setError(null);
    try {
      if (state.kind === "space" && state.mode === "edit") {
        if (!(await confirmDialog({ title: `Delete the space “${state.space.name}”?`, message: "It must be empty.", confirmLabel: "Delete space", danger: true }))) return;
        await deleteSpace.mutateAsync(state.space.id);
      } else if (state.kind === "folder" && state.mode === "edit") {
        if (!(await confirmDialog({ title: `Delete the folder “${state.folder.name}”?`, message: "Its lists move up into the space.", confirmLabel: "Delete folder", danger: true }))) return;
        await deleteFolder.mutateAsync(state.folder.id);
      } else if (state.kind === "list" && state.mode === "edit") {
        await updateList.mutateAsync({ id: state.list.id, patch: { archived: !state.list.archived } });
      }
      onDeleted?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  }

  const title = `${editing ? "Edit" : "New"} ${TITLES[state.kind]}`;
  const others = users.filter((u) => u.id !== me?.id);

  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="space-y-5 px-5 pb-5 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <div className="flex items-end gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl text-2xl" style={{ background: `${color ?? "#64748b"}22` }} aria-hidden>
            {emoji || <span className="size-4 rounded-full" style={{ background: color ?? "#64748b" }} />}
          </span>
          <div className="flex-1">
            <Label htmlFor="item-name">Name</Label>
            <Input id="item-name" autoFocus required maxLength={state.kind === "list" ? 80 : 60} value={name} onChange={(e) => setName(e.target.value)} placeholder={state.kind === "space" ? "e.g. Marketing" : state.kind === "folder" ? "e.g. Campaigns" : "e.g. Q1 Launch"} />
          </div>
        </div>

        <EmojiPicker value={emoji} onChange={setEmoji} label={state.kind === "list" ? "Icon (optional)" : "Icon"} />
        {state.kind === "list" && emoji && (
          <button type="button" className="-mt-3 text-xs text-muted underline-offset-2 hover:underline" onClick={() => setEmoji("")}>
            Use a color dot instead of an icon
          </button>
        )}
        <ColorPicker value={color} onChange={setColor} allowNone={state.kind === "folder"} />

        {state.kind === "list" && (
          <div>
            <Label htmlFor="item-desc">Description (optional)</Label>
            <textarea
              id="item-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="What is this list for?"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </div>
        )}

        {state.kind !== "space" && (
          <div>
            <Label htmlFor="item-place">{state.kind === "folder" ? "Space" : "Location"}</Label>
            <select id="item-place" value={place} onChange={(e) => setPlace(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
              {spaces.map((s) =>
                state.kind === "folder" ? (
                  <option key={s.id} value={`s:${s.id}`}>
                    {s.emoji} {s.name}
                  </option>
                ) : (
                  <optgroup key={s.id} label={`${s.emoji} ${s.name}`}>
                    <option value={`s:${s.id}`}>{s.name} (top level)</option>
                    {s.folders.map((f) => (
                      <option key={f.id} value={`f:${f.id}`}>
                        {f.emoji} {f.name}
                      </option>
                    ))}
                  </optgroup>
                ),
              )}
            </select>
          </div>
        )}

        {state.kind === "space" && (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="size-4 accent-accent" />
              <span className="flex-1">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <Lock className="size-3.5" /> Private space
                </span>
                <span className="block text-xs text-muted">Only you and the people you pick can see it, its lists and notes. Not even admins.</span>
              </span>
            </label>
            {isPrivate && (
              <div className="max-h-40 space-y-1 overflow-y-auto">
                <p className="text-xs text-muted">You&apos;re always a member.</p>
                {others.map((u) => {
                  const on = memberIds.includes(u.id);
                  return (
                    <label key={u.id} className={cn("flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/5", on && "bg-accent/10")}>
                      <input type="checkbox" className="size-4 accent-accent" checked={on} onChange={(e) => setMemberIds((ids) => (e.target.checked ? [...ids, u.id] : ids.filter((x) => x !== u.id)))} />
                      <Avatar name={u.name} color={u.avatarColor} size={22} />
                      <span className="text-sm">{u.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <div className="flex items-center gap-2 border-t border-border pt-4">
          {editing && (state.kind !== "space" || me?.role !== "MEMBER") && (
            <Button type="button" variant="ghost" className="h-9 px-2 text-muted hover:text-danger" onClick={destroy} disabled={busy}>
              {state.kind === "list" ? (
                <>
                  <Archive className="size-4" /> {state.list.archived ? "Unarchive" : "Archive"}
                </>
              ) : (
                <>
                  <Trash2 className="size-4" /> Delete
                </>
              )}
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !name.trim()}>
            {editing ? "Save" : `Create ${TITLES[state.kind]}`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
