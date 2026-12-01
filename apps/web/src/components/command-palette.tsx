"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { FilePlus, FileText, Hash, Keyboard, MessageSquare, Play, Plus, Rows3, Search, Sparkles, Square, Table2 } from "lucide-react";
import { noteTitle, tableName } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { useTasks } from "@/lib/tasks";
import { findDm, useChannels, useOpenDm } from "@/lib/chat";
import { allLists, useSpaces } from "@/lib/spaces";
import { useCreateNote, useNoteSearch } from "@/lib/notes";
import { useCreateTable, useTableSearch } from "@/lib/tables";
import { useFeature } from "@/lib/company";
import { useCurrentTimer, useStartTimer, useStopTimer } from "@/lib/time";
import { navFor } from "@/lib/nav";
import { Avatar } from "./ui";
import { Modal } from "./modal";
import { useQuickAdd } from "./tasks/quick-add";
import { useOpenTask } from "./tasks/use-open-task";
import { useAssistant } from "./assistant/assistant-panel";
import { useModKey, useShortcuts } from "./shortcuts";

const PaletteContext = createContext<{ openPalette: () => void }>({ openPalette: () => {} });
export const useCommandPalette = () => useContext(PaletteContext);

function Palette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const { data: channels = [] } = useChannels();
  const { data: spaces = [] } = useSpaces();
  const { data: running } = useCurrentTimer();
  const { data: tasks = [] } = useTasks(debounced.length >= 2 ? { q: debounced, status: "TODO,IN_PROGRESS" } : { assigneeId: "me", status: "IN_PROGRESS" });
  const { openQuickAdd } = useQuickAdd();
  const { openTask } = useOpenTask();
  const assistant = useAssistant();
  const { openHelp } = useShortcuts();
  const startTimer = useStartTimer();
  const stopTimer = useStopTimer();
  const openDm = useOpenDm();
  const createNote = useCreateNote();
  const notesOn = useFeature("notes");
  const timeOn = useFeature("time");
  // Titles are matched right here; the server also searches inside notes (its snippet joins the match text).
  const { data: noteHits = [] } = useNoteSearch(debounced);
  const hitText = new Map(noteHits.map((h) => [h.id, h.snippet]));
  const notes = spaces.flatMap((space) => space.notes.map((note) => ({ space, note })));
  // Tables by name are listed from the sidebar data; rows matching the search come from the server.
  const tablesOn = useFeature("tables");
  const createTable = useCreateTable();
  const tables = spaces.flatMap((space) => space.tables.map((table) => ({ space, table })));
  const { data: tableHits = [] } = useTableSearch(debounced);
  const rowHits = tableHits.filter((h) => h.row);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 200);
    return () => clearTimeout(t);
  }, [search]);

  // cmdk marks the highlighted option but never sets aria-activedescendant, so screen readers
  // wouldn't announce it while arrowing through results. Keep the input pointing at it.
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const input = inputRef.current;
    if (!list || !input) return;
    const sync = () => {
      const selected = list.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]');
      if (selected?.id) input.setAttribute("aria-activedescendant", selected.id);
      else input.removeAttribute("aria-activedescendant");
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-selected"] });
    return () => observer.disconnect();
  }, []);

  /** Close first so focus returns to the page, then act. */
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const mod = useModKey();

  return (
    <Modal title="Command menu" bare onClose={onClose} className="max-w-xl overflow-hidden">
      <Command label="Command menu" loop>
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="size-4 shrink-0 text-muted" />
          <Command.Input
            ref={inputRef}
            data-autofocus
            value={search}
            onValueChange={setSearch}
            placeholder="Search tasks, people, pages… or type a command"
            className="h-12 min-w-0 flex-1 bg-transparent text-sm placeholder:text-muted focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-border px-1.5 text-[11px] text-muted">Esc</kbd>
        </div>
        <Command.List ref={listRef} className="max-h-[min(60vh,420px)] overflow-y-auto py-2">
          <Command.Empty className="px-4 py-8 text-center text-sm text-muted">Nothing matches “{search}”.</Command.Empty>

          <Command.Group heading="Actions">
            <Command.Item value="new task create add" onSelect={run(openQuickAdd)}>
              <Plus className="size-4 text-muted" /> New task <kbd className="ml-auto text-xs text-muted">N</kbd>
            </Command.Item>
            {!timeOn ? null : running ? (
              <Command.Item value="stop timer tracking" onSelect={run(() => stopTimer.mutate())}>
                <Square className="size-4 text-muted" /> Stop timer{running.task ? `: ${running.task.title}` : ""}
              </Command.Item>
            ) : (
              <Command.Item value="start timer tracking" onSelect={run(() => startTimer.mutate({}))}>
                <Play className="size-4 text-muted" /> Start timer (no task)
              </Command.Item>
            )}
            {assistant.enabled && (
              <Command.Item value="ask zing planner ai assistant chatgpt gpt openai" onSelect={run(assistant.toggle)}>
                <Sparkles className="size-4 text-muted" /> Ask Zing <kbd className="ml-auto text-xs text-muted">{mod} J</kbd>
              </Command.Item>
            )}
            {tablesOn && spaces.length > 0 && (
              <Command.Item value="new table database spreadsheet sheet" onSelect={run(() => router.push(`/tables/${createTable.create({ spaceId: spaces[0].id })}`))}>
                <Table2 className="size-4 text-muted" /> New table <span className="ml-auto text-xs text-muted">in {spaces[0].name}</span>
              </Command.Item>
            )}
            {notesOn && spaces.length > 0 && (
              <Command.Item value="new note page doc write" onSelect={run(() => router.push(`/notes/${createNote.create({ spaceId: spaces[0].id })}`))}>
                <FilePlus className="size-4 text-muted" /> New note <span className="ml-auto text-xs text-muted">in {spaces[0].name}</span>
              </Command.Item>
            )}
            <Command.Item value="keyboard shortcuts help" onSelect={run(openHelp)}>
              <Keyboard className="size-4 text-muted" /> Keyboard shortcuts <kbd className="ml-auto text-xs text-muted">?</kbd>
            </Command.Item>
          </Command.Group>

          <Command.Group heading="Go to">
            {navFor(me).map((n) => (
              <Command.Item key={n.href} value={`go ${n.label}`} onSelect={run(() => router.push(n.href))}>
                <n.icon className="size-4 text-muted" /> {n.label}
                <kbd className="ml-auto text-xs text-muted">G {n.key.toUpperCase()}</kbd>
              </Command.Item>
            ))}
          </Command.Group>
          {spaces.length > 0 && (
            <Command.Group heading="Spaces & lists">
              {spaces.map((s) => (
                <Command.Item key={s.id} value={`space ${s.name}`} onSelect={run(() => router.push(`/spaces/${s.id}`))}>
                  <span className="w-4 text-center" aria-hidden>{s.emoji}</span> {s.name}
                </Command.Item>
              ))}
              {allLists(spaces).map((p) => (
                <Command.Item key={p.list.id} value={`list ${p.space.name} ${p.folder?.name ?? ""} ${p.list.name}`} onSelect={run(() => router.push(`/lists/${p.list.id}`))}>
                  <span className="w-4 text-center" aria-hidden>{p.list.emoji ?? "•"}</span> {p.list.name}
                  <span className="ml-auto text-xs text-muted">{p.folder ? `${p.space.name} › ${p.folder.name}` : p.space.name}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {notes.length > 0 && debounced.length >= 1 && (
            <Command.Group heading="Notes">
              {notes.map(({ space, note }) => (
                <Command.Item key={note.id} value={`note ${noteTitle(note)} ${space.name} ${hitText.get(note.id) ?? ""} ${note.id}`} onSelect={run(() => router.push(`/notes/${note.id}`))}>
                  <span className="w-4 text-center" aria-hidden>
                    {note.emoji ?? <FileText className="size-4 text-muted" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{noteTitle(note)}</span>
                    {hitText.get(note.id) && <span className="block truncate text-xs text-muted">{hitText.get(note.id)}</span>}
                  </span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{space.name}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {tablesOn && debounced.length >= 1 && tables.length + rowHits.length > 0 && (
            <Command.Group heading="Tables">
              {tables.map(({ space, table }) => (
                <Command.Item key={table.id} value={`table ${tableName(table)} ${space.name} ${table.id}`} onSelect={run(() => router.push(`/tables/${table.id}`))}>
                  <span className="w-4 text-center" aria-hidden>
                    {table.emoji ?? <Table2 className="size-4 text-muted" />}
                  </span>
                  <span className="truncate">{tableName(table)}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{space.name}</span>
                </Command.Item>
              ))}
              {rowHits.map(({ table, row }) => (
                <Command.Item key={row!.id} value={`row ${debounced} ${row!.snippet} ${tableName(table)} ${row!.id}`} onSelect={run(() => router.push(`/tables/${table.id}?row=${row!.id}`))}>
                  <span className="w-4 text-center" aria-hidden>
                    <Rows3 className="size-4 text-muted" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{row!.snippet}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{tableName(table)}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {tasks.length > 0 && (
            <Command.Group heading={debounced.length >= 2 ? "Tasks" : "In progress"}>
              {tasks.slice(0, 8).map((t) => (
                <Command.Item key={t.id} value={`task ${t.title} ${t.project?.name ?? ""} ${t.id}`} onSelect={run(() => openTask(t.id))}>
                  <span className="size-2 shrink-0 rounded-full" style={{ background: t.project?.color ?? "var(--border)" }} aria-hidden />
                  <span className="truncate">{t.title}</span>
                  {t.project && <span className="ml-auto shrink-0 text-xs text-muted">{t.project.name}</span>}
                </Command.Item>
              ))}
            </Command.Group>
          )}

          <Command.Group heading="Message">
            {channels
              .filter((c) => c.type === "PUBLIC")
              .map((c) => (
                <Command.Item key={c.id} value={`channel #${c.name}`} onSelect={run(() => router.push(`/chat/${c.id}`))}>
                  <Hash className="size-4 text-muted" /> {c.name}
                </Command.Item>
              ))}
            {users
              .filter((u) => u.id !== me?.id)
              .map((u) => (
                <Command.Item
                  key={u.id}
                  value={`message dm ${u.name} ${u.email}`}
                  // mutateAsync, not mutate(…, { onSuccess }): the menu unmounts as it closes, and React Query
                  // drops per-call callbacks of unmounted components, so we'd never navigate.
                  onSelect={run(() => {
                    const existing = findDm(channels, u.id);
                    return (existing ? Promise.resolve(existing) : openDm.mutateAsync(u.id)).then((c) => router.push(`/chat/${c.id}`)).catch(() => router.push("/chat"));
                  })}
                >
                  <Avatar name={u.name} color={u.avatarColor} size={18} /> {u.name}
                  <MessageSquare className="ml-auto size-3.5 text-muted" aria-hidden />
                </Command.Item>
              ))}
          </Command.Group>
        </Command.List>
      </Command>
    </Modal>
  );
}

/** ⌘K / Ctrl+K anywhere opens the command menu. */
export function CommandPaletteProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const openPalette = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <PaletteContext.Provider value={{ openPalette }}>
      {children}
      {open && <Palette onClose={close} />}
    </PaletteContext.Provider>
  );
}
