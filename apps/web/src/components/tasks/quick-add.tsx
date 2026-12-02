"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, CornerDownLeft, Flag, Folder, Plus, Timer, User } from "lucide-react";
import type { CreateTaskInput } from "@orbit/shared";
import { parseQuickAdd, type QuickAddChip } from "@/lib/quick-add";
import { useCreateTask, useProjects } from "@/lib/tasks";
import { useUsers } from "@/lib/users";
import { cn } from "@/lib/cn";

const CHIP_ICON: Record<QuickAddChip["kind"], typeof Flag> = {
  date: CalendarClock,
  estimate: Timer,
  project: Folder,
  assignee: User,
  priority: Flag,
};

export function QuickAddInput({
  defaults,
  autoFocus,
  placeholder = "Add a task… try “Review deck tomorrow 3pm 1h #project !high @name”",
  onCreated,
  onFailed,
  initial,
  onCancel,
  className,
}: {
  defaults?: Partial<CreateTaskInput>;
  autoFocus?: boolean;
  placeholder?: string;
  /** Called as soon as Enter is pressed: the task already shows while it saves. */
  onCreated?: () => void;
  /** The save failed after `onCreated` (this input may be gone by then): the text, to try again. */
  onFailed?: (text: string, error: Error) => void;
  initial?: { text: string; error: string };
  onCancel?: () => void;
  className?: string;
}) {
  const [text, setText] = useState(initial?.text ?? "");
  const [failed, setFailed] = useState(initial?.error);
  const { data: projects = [] } = useProjects();
  const { data: users = [] } = useUsers();
  const create = useCreateTask();
  const parsed = useMemo(() => parseQuickAdd(text, { projects, users }), [text, projects, users]);

  function submit() {
    if (!parsed.title) return;
    const typed = text;
    setFailed(undefined);
    create
      .mutateAsync({
        ...defaults,
        title: parsed.title,
        ...(parsed.dueAt && { dueAt: parsed.dueAt, dueHasTime: parsed.dueHasTime }),
        ...(parsed.estimateMin && { estimateMin: parsed.estimateMin }),
        ...(parsed.projectId && { projectId: parsed.projectId }),
        ...(parsed.assigneeId && { assigneeId: parsed.assigneeId }),
        ...(parsed.priority && { priority: parsed.priority }),
      })
      .catch((err: Error) => (onFailed ? onFailed(typed, err) : setFailed(err.message)));
    setText(""); // clear immediately so rapid entry feels instant
    onCreated?.();
  }

  return (
    <div className={cn("rounded-xl border border-border bg-surface shadow-sm focus-within:border-accent", className)}>
      <div className="flex items-center gap-2 px-3">
        <Plus className="size-4 shrink-0 text-muted" />
        <input
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape") onCancel?.();
          }}
          placeholder={placeholder}
          aria-label="New task"
          className="h-11 min-w-0 flex-1 bg-transparent text-sm placeholder:text-muted focus:outline-none"
        />
        {text && (
          <kbd className="hidden items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px] text-muted sm:inline-flex">
            <CornerDownLeft className="size-3" /> add
          </kbd>
        )}
      </div>
      {parsed.chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2">
          {parsed.chips.map((chip) => {
            const Icon = CHIP_ICON[chip.kind];
            return (
              <span key={chip.kind} className="inline-flex items-center gap-1 rounded-md bg-accent/10 px-2 py-0.5 text-xs capitalize text-accent">
                <Icon className="size-3" /> {chip.label}
              </span>
            );
          })}
        </div>
      )}
      {failed && <p className="border-t border-border px-3 py-2 text-xs text-danger">Couldn&apos;t save: {failed}</p>}
    </div>
  );
}

const QuickAddContext = createContext<{ openQuickAdd: () => void }>({ openQuickAdd: () => {} });
export const useQuickAdd = () => useContext(QuickAddContext);

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** Global quick-add: press N anywhere (outside a text field) to open. */
export function QuickAddProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  /** A task whose save failed after the box closed: shown again with the error. */
  const [retry, setRetry] = useState<{ text: string; error: string }>();
  const openQuickAdd = useCallback(() => setOpen(true), []);
  const close = useCallback(() => {
    setOpen(false);
    setRetry(undefined);
  }, []);
  const backdrop = useRef<HTMLDivElement>(null);
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <QuickAddContext.Provider value={{ openQuickAdd }}>
      {children}
      {open && (
        <div
          ref={backdrop}
          role="dialog"
          aria-label="Add a task"
          className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 px-4 pt-[18vh] backdrop-blur-[2px]"
          // Close on a full click on the backdrop (not mousedown), so the click can't fall through to the page.
          onMouseDown={(e) => {
            pressedBackdrop.current = e.target === backdrop.current;
          }}
          onClick={(e) => {
            if (pressedBackdrop.current && e.target === backdrop.current) close();
            pressedBackdrop.current = false;
          }}
        >
          <div className="w-full max-w-xl">
            <QuickAddInput
              key={retry?.text}
              autoFocus
              className="shadow-2xl"
              initial={retry}
              onCreated={close}
              onFailed={(text, err) => {
                setRetry({ text, error: err.message });
                setOpen(true);
              }}
              onCancel={close}
            />
            <p className="mt-2 text-center text-xs text-white/80">
              <b>#project</b> · <b>@person</b> · <b>!high</b> · <b>1h</b> · “tomorrow 3pm” · Esc to close
            </p>
          </div>
        </div>
      )}
    </QuickAddContext.Provider>
  );
}
