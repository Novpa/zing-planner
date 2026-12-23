"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArchiveRestore, CloudOff, Download, FileText, FolderInput, History, ImagePlus, Loader2, MoreHorizontal, Palette, Plus, SmilePlus, Trash2, X } from "lucide-react";
import { noteTitle } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import { useUsers } from "@/lib/users";
import { useSpaces } from "@/lib/spaces";
import { canAddSubpage, canDeleteNote, notePath, subpagesOf, useCreateNote, useDeleteNote, useNote, useRestoreNote, useTrashNote, useUpdateNote } from "@/lib/notes";
import type { NoteSyncStatus } from "@/lib/note-provider";
import { exportNote, type ExportFormat } from "@/lib/notes-export";
import { cn } from "@/lib/cn";
import { Avatar, Button } from "@/components/ui";
import { ColorPicker, EmojiPicker } from "@/components/spaces/ui";
import { MenuItem, Popover } from "@/components/notes/popover";
import { MoveNoteDialog } from "@/components/notes/move-note-dialog";
import { HistoryDialog } from "@/components/notes/history-dialog";
import type { NoteEditorInstance } from "@/components/notes/note-editor";
import { NotePageSkeleton } from "@/components/skeletons";

const NoteEditor = dynamic(() => import("@/components/notes/note-editor"), {
  ssr: false,
  loading: () => <EditorSkeleton />,
});

function EditorSkeleton() {
  return (
    <div className="space-y-3 pt-2" aria-hidden>
      {["w-11/12", "w-4/5", "w-2/3"].map((w) => (
        <div key={w} className={cn("h-4 animate-pulse rounded bg-foreground/5", w)} />
      ))}
    </div>
  );
}

function SyncBadge({ status }: { status: NoteSyncStatus }) {
  if (status === "synced") return <span className="text-xs text-muted">Saved</span>;
  if (status === "offline")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-warning" title="Your edits are kept and sync when you're back online">
        <CloudOff className="size-3.5" /> Offline
      </span>
    );
  if (status === "missing") return <span className="text-xs text-danger">Not available</span>;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted">
      <Loader2 className="size-3.5 animate-spin" /> Connecting…
    </span>
  );
}

/** The title grows with its text; Enter jumps into the document. */
function TitleInput({ value, onChange, onEnter }: { value: string; onChange: (v: string) => void; onEnter: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      maxLength={200}
      placeholder="Untitled"
      aria-label="Title"
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ""))}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onEnter();
        }
      }}
      className="block w-full resize-none overflow-hidden bg-transparent text-4xl font-bold leading-tight tracking-tight outline-none placeholder:text-foreground/20"
    />
  );
}

export default function NotePage() {
  const { noteId } = useParams<{ noteId: string }>();
  const router = useRouter();
  const { data: note, error } = useNote(noteId);
  const { data: spaces = [] } = useSpaces();
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const update = useUpdateNote();
  const create = useCreateNote();
  const trash = useTrashNote();
  const restore = useRestoreNote();
  const remove = useDeleteNote();

  const [editor, setEditor] = useState<NoteEditorInstance | null>(null);
  const [status, setStatus] = useState<NoteSyncStatus>("connecting");
  const [others, setOthers] = useState<{ name: string; color: string }[]>([]);
  const [moving, setMoving] = useState(false);
  const [history, setHistory] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);

  // Title: typed locally, saved shortly after you stop typing (and kept in sync when someone else renames it).
  const [title, setTitle] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shownTitle = title ?? note?.title ?? "";
  const changeTitle = (value: string) => {
    setTitle(value);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      update.mutate({ id: noteId, patch: { title: value } }, { onSettled: () => setTitle(null) });
    }, 500);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const onEditor = useCallback((e: NoteEditorInstance | null) => setEditor(e), []);
  const onPresence = useCallback((names: { name: string; color: string }[]) => setOthers(names), []);

  const space = note && spaces.find((s) => s.id === note.spaceId);
  const path = space ? notePath(space, noteId) : [];
  const folder = space && path[0]?.folderId ? space.folders.find((f) => f.id === path[0].folderId) : null;
  const subpages = space ? subpagesOf(space, noteId) : [];
  const archived = !!note?.archivedAt;
  const canDelete = !!note && canDeleteNote(me, note);
  const [confirmForever, setConfirmForever] = useState(false);
  // After deleting, go up a level: the parent page, or the space.
  const upHref = note?.parentId ? `/notes/${note.parentId}` : space ? `/spaces/${space.id}` : "/spaces";

  const download = async (format: ExportFormat) => {
    if (!editor || !note) return;
    setExporting(format);
    try {
      await exportNote(format, {
        title: noteTitle({ title: shownTitle }),
        emoji: note.emoji,
        blocks: editor.document,
        markdown: () => editor.blocksToMarkdownLossy(editor.document),
      });
    } finally {
      setExporting(null);
    }
  };

  const newSubpage = () => {
    const id = create.create({ parentId: noteId });
    router.push(`/notes/${id}`);
  };

  if (error) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <div className="mx-auto max-w-md space-y-2 py-16 text-center">
        <h1 className="text-lg font-semibold">{missing ? "Note not found" : "Couldn't open this note"}</h1>
        <p className="text-sm text-muted">{missing ? "It may be in a private space, or it was deleted." : error.message}</p>
        <Link href="/spaces" className="text-sm text-accent hover:underline">
          All spaces
        </Link>
      </div>
    );
  }
  if (!note || !me) return <NotePageSkeleton />;

  return (
    <div className="mx-auto max-w-3xl pb-24">
      {/* Top bar: where it lives, who's here, save state, actions. */}
      <div className="mb-4 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1 text-sm text-muted">
          {space && (
            <Link href={`/spaces/${space.id}`} className="shrink-0 hover:text-foreground">
              {space.emoji} {space.name}
            </Link>
          )}
          {folder && (
            <>
              <span aria-hidden>›</span>
              <span className="shrink-0">
                {folder.emoji} {folder.name}
              </span>
            </>
          )}
          {path.slice(0, -1).map((p) => (
            <span key={p.id} className="flex min-w-0 items-center gap-1">
              <span aria-hidden>›</span>
              <Link href={`/notes/${p.id}`} className="truncate hover:text-foreground">
                {p.emoji ?? "📄"} {noteTitle(p)}
              </Link>
            </span>
          ))}
        </nav>
        {others.length > 0 && (
          <span className="flex items-center gap-1.5 text-xs text-muted" aria-label={`Also here: ${others.map((o) => o.name).join(", ")}`}>
            <span className="flex -space-x-1.5">
              {others.slice(0, 5).map((o, i) => (
                <span key={i} className="rounded-full ring-2 ring-background" title={o.name}>
                  <Avatar name={o.name} color={o.color} size={22} />
                </span>
              ))}
            </span>
            {others.length === 1 ? `${others[0].name.split(" ")[0]} is here` : `${others.length} here`}
          </span>
        )}
        {!archived && <SyncBadge status={status} />}
        <button
          onClick={() => setHistory(true)}
          aria-label="History"
          title="History: every saved version"
          className="grid size-8 place-items-center rounded-lg text-muted hover:bg-foreground/5 hover:text-foreground"
        >
          <History className="size-4" />
        </button>
        <Popover
          align="right"
          panelClassName="w-56"
          trigger={({ open, toggle }) => (
            <button
              onClick={toggle}
              aria-expanded={open}
              aria-haspopup="menu"
              aria-label="Note actions"
              className="grid size-8 place-items-center rounded-lg text-muted hover:bg-foreground/5 hover:text-foreground"
            >
              <MoreHorizontal className="size-4" />
            </button>
          )}
        >
          {(close) => (
            <div role="menu">
              <p className="px-2.5 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wider text-muted">Download</p>
              {(
                [
                  ["pdf", "PDF"],
                  ["docx", "Word (.docx)"],
                  ["md", "Markdown"],
                ] as const
              ).map(([format, label]) => (
                <MenuItem key={format} icon={exporting === format ? Loader2 : Download} disabled={!editor || !!exporting} onClick={() => void download(format).then(close)}>
                  {label}
                </MenuItem>
              ))}
              <div className="my-1 border-t border-border" />
              {!archived && (
                <MenuItem
                  icon={FolderInput}
                  onClick={() => {
                    close();
                    setMoving(true);
                  }}
                >
                  Move to…
                </MenuItem>
              )}
              {archived ? (
                <MenuItem icon={ArchiveRestore} onClick={() => restore.mutate(noteId, { onSuccess: close })}>
                  Restore
                </MenuItem>
              ) : (
                canDelete && (
                  <MenuItem
                    icon={Trash2}
                    danger
                    onClick={() => {
                      close();
                      trash.mutate({ id: noteId, title: noteTitle({ title: shownTitle }) });
                      router.push(upHref);
                    }}
                  >
                    Delete{subpages.length ? " (with sub-pages)" : ""}
                  </MenuItem>
                )
              )}
              {me.role === "ADMIN" && archived && (
                <MenuItem
                  icon={Trash2}
                  danger
                  onClick={() => (confirmForever ? remove.mutate(noteId, { onSuccess: () => router.push(upHref) }) : setConfirmForever(true))}
                >
                  {confirmForever ? "Click again: can't be undone" : "Delete forever"}
                </MenuItem>
              )}
            </div>
          )}
        </Popover>
      </div>

      {archived && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <Trash2 className="size-4 shrink-0" /> This note is in the Trash. Restore it to edit it again.
          <Button variant="outline" className="ml-auto h-8" onClick={() => restore.mutate(noteId)} disabled={restore.isPending}>
            <ArchiveRestore className="size-4" /> Restore
          </Button>
        </div>
      )}

      {/* Cover band in the note's color. */}
      {note.color && (
        <div
          className="-mx-4 mb-6 h-28 rounded-3xl md:mx-0"
          style={{
            background: `linear-gradient(135deg, ${note.color}, ${note.color}55)`,
          }}
          aria-hidden
        />
      )}

      <div className="group/head">
        {note.emoji && (
          <Popover
            className={cn("w-fit", note.color && "-mt-14")}
            panelClassName="w-80 p-3"
            trigger={({ toggle }) => (
              <button
                onClick={toggle}
                disabled={archived}
                className="mb-2 grid size-20 place-items-center rounded-2xl text-6xl leading-none hover:bg-foreground/5"
                aria-label="Change icon"
              >
                {note.emoji}
              </button>
            )}
          >
            {(close) => (
              <div className="space-y-3">
                <EmojiPicker value={note.emoji ?? ""} onChange={(emoji) => (update.mutate({ id: noteId, patch: { emoji } }), close())} />
                <Button variant="ghost" className="h-8 w-full" onClick={() => (update.mutate({ id: noteId, patch: { emoji: null } }), close())}>
                  Remove icon
                </Button>
              </div>
            )}
          </Popover>
        )}

        {!archived && (
          <div className="mb-1 flex flex-wrap gap-1 text-sm text-muted opacity-100 transition-opacity md:opacity-0 md:group-hover/head:opacity-100 md:focus-within:opacity-100">
            {!note.emoji && (
              <Button variant="ghost" className="h-7 px-2 text-muted" onClick={() => update.mutate({ id: noteId, patch: { emoji: "📝" } })}>
                <SmilePlus className="size-4" /> Add icon
              </Button>
            )}
            <Popover
              panelClassName="w-80 p-3"
              trigger={({ toggle }) => (
                <Button variant="ghost" className="h-7 px-2 text-muted" onClick={toggle}>
                  {note.color ? <Palette className="size-4" /> : <ImagePlus className="size-4" />} {note.color ? "Change cover" : "Add cover"}
                </Button>
              )}
            >
              {(close) => <ColorPicker allowNone value={note.color} onChange={(c) => (update.mutate({ id: noteId, patch: { color: c } }), close())} />}
            </Popover>
          </div>
        )}

        {archived ? (
          <h1 className="text-4xl font-bold leading-tight tracking-tight">{noteTitle(note)}</h1>
        ) : (
          <TitleInput value={shownTitle} onChange={changeTitle} onEnter={() => editor?.focus()} />
        )}
        <p className="mt-2 text-xs text-muted">{note.updatedBy ? `Edited by ${note.updatedBy.name}` : note.createdBy ? `Created by ${note.createdBy.name}` : null}</p>
      </div>

      {/* Sub-pages */}
      {(subpages.length > 0 || (!archived && space && canAddSubpage(space, noteId))) && (
        <div className="mt-5 flex flex-wrap gap-2">
          {subpages.map((p) => (
            <span key={p.id} className="group/sub inline-flex max-w-full items-center rounded-lg border border-border bg-surface text-sm hover:border-accent/50 hover:bg-accent/5">
              <Link href={`/notes/${p.id}`} className="inline-flex min-w-0 items-center gap-1.5 py-1.5 pl-2.5 pr-2.5 group-hover/sub:pr-1">
                <span aria-hidden>{p.emoji ?? <FileText className="size-4 text-muted" />}</span>
                <span className="truncate">{noteTitle(p)}</span>
              </Link>
              {!archived && canDeleteNote(me, p) && (
                <button
                  onClick={() => trash.mutate({ id: p.id, title: noteTitle(p) })}
                  className="mr-1 hidden rounded p-0.5 text-muted hover:bg-danger/10 hover:text-danger focus-visible:inline-flex group-hover/sub:inline-flex max-md:inline-flex"
                  aria-label={`Delete ${noteTitle(p)}`}
                  title="Delete (moves to Trash)"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </span>
          ))}
          {!archived && space && canAddSubpage(space, noteId) && (
            <button
              onClick={newSubpage}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-sm text-muted hover:border-accent hover:text-accent"
            >
              <Plus className="size-4" /> Sub-page
            </button>
          )}
        </div>
      )}

      {/* On wide screens the editor's block handles hang in the left margin, so text lines up with the title. */}
      <div className="mt-6 md:-ml-[54px]">
        {archived ? null : <NoteEditor key={noteId} noteId={noteId} me={me} people={users} onEditor={onEditor} onStatus={setStatus} onPresence={onPresence} />}
      </div>

      {moving && <MoveNoteDialog note={note} onClose={() => setMoving(false)} />}
      {history && <HistoryDialog noteId={noteId} onClose={() => setHistory(false)} />}
    </div>
  );
}
