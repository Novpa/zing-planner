"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Brain, Check, ChevronDown, Loader2, Mic, RotateCcw, Sparkles, Square, Volume2, VolumeX, X } from "lucide-react";
import type { AssistantAction, AssistantStreamEvent } from "@orbit/shared";
import { streamAssistant, useAssistantStatus } from "@/lib/assistant";
import { useCreateTask, useUpdateTask } from "@/lib/tasks";
import { useCreateEvent } from "@/lib/events";
import { useStartTimer } from "@/lib/time";
import { newId, useCreateNote } from "@/lib/notes";
import { useFeature } from "@/lib/company";
import { cn } from "@/lib/cn";
import { useLockPageScrollOnPhones, useVisibleViewportStyle } from "@/lib/use-visible-viewport";
import { useSpeaker } from "@/lib/speak";
import { canRecordVoice, useVoiceInput } from "@/lib/voice";
import { Button } from "@/components/ui";
import { useOpenTask } from "@/components/tasks/use-open-task";
import { RichText } from "./rich-text";

type ActionState = "pending" | "applying" | "done" | "dismissed" | "failed";
type Turn =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      actions: { action: AssistantAction; state: ActionState; result?: string }[];
      status?: string;
      error?: string;
      streaming?: boolean;
      /** Answered (from some point on) by the stronger model. */
      deep?: boolean;
    };

const STORAGE_KEY = "orbit.assistant.v1";
const DEEP_KEY = "zing.assistant.deep";
const READ_ALOUD_KEY = "zing.assistant.read-aloud";

/** A remembered on/off switch (per browser); storage may be blocked, then it just isn't remembered. */
function useStoredSwitch(key: string) {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setOn((was) => {
      try {
        localStorage.setItem(key, was ? "0" : "1");
      } catch {
        /* not remembered */
      }
      return !was;
    });
  return [on, toggle] as const;
}
const SUGGESTIONS = ["What should I focus on today?", "Plan my afternoon around my calendar", "How much time did I track this week?", "What's overdue?"];
/** Shown when Zing can read tables and notes. */
const REVIEW_SUGGESTIONS = ["Review what's in our tables and notes", "Write a strategy document from our data"];

const AssistantContext = createContext<{ toggle: () => void; enabled: boolean }>({ toggle: () => {}, enabled: false });
export const useAssistant = () => useContext(AssistantContext);

function load(): Turn[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Turn[]).map((t) => (t.role === "assistant" ? { ...t, streaming: false, status: undefined } : t)) : [];
  } catch {
    return [];
  }
}

/** The text history sent to the model; includes what happened to earlier proposals. */
function toHistory(turns: Turn[]) {
  return turns
    .map((t) => {
      if (t.role === "user") return { role: "user" as const, text: t.text };
      const outcomes = t.actions.map((a) => `- ${a.action.summary}: ${a.state === "done" ? "confirmed by user" : a.state === "dismissed" ? "dismissed by user" : "not confirmed"}`);
      const text = [t.text.trim(), outcomes.length ? `[Proposals]\n${outcomes.join("\n")}` : ""].filter(Boolean).join("\n\n");
      return { role: "assistant" as const, text: text || "(no answer)" };
    })
    .slice(-20)
    .map((m) => ({ ...m, text: m.text.slice(0, 4000) }));
}

function ActionCard({ item, onApply, onDismiss }: { item: Extract<Turn, { role: "assistant" }>["actions"][number]; onApply: () => void; onDismiss: () => void }) {
  const label = { create_task: "New task", update_task: "Update task", schedule_block: "Calendar block", start_timer: "Timer", create_note: "New note" }[item.action.type];
  const [preview, setPreview] = useState(false);
  return (
    <div className={cn("rounded-lg border p-3", item.state === "done" ? "border-emerald-500/40 bg-emerald-500/5" : "border-border bg-background")}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-0.5 text-sm">{item.action.summary}</p>
      {item.action.type === "create_note" && (
        <>
          <button onClick={() => setPreview((p) => !p)} className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline" aria-expanded={preview}>
            <ChevronDown className={cn("size-3.5 transition-transform", preview && "rotate-180")} /> {preview ? "Hide preview" : "Preview"}
          </button>
          {preview && (
            <div className="mt-2 max-h-80 overflow-y-auto rounded-md border border-border bg-surface p-3">
              <RichText text={item.action.input.markdown} />
            </div>
          )}
        </>
      )}
      <div className="mt-2 flex items-center gap-2">
        {item.state === "pending" || item.state === "failed" ? (
          <>
            <Button className="h-7 px-2.5 text-xs" onClick={onApply}>
              <Check className="size-3.5" /> Confirm
            </Button>
            <Button variant="ghost" className="h-7 px-2 text-xs" onClick={onDismiss}>
              Dismiss
            </Button>
            {item.state === "failed" && <span className="text-xs text-danger">{item.result ?? "Didn't work"}</span>}
          </>
        ) : item.state === "applying" ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <Loader2 className="size-3.5 animate-spin" /> Applying…
          </span>
        ) : item.state === "done" ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
            <Check className="size-3.5" /> Done
          </span>
        ) : (
          <span className="text-xs text-muted">Dismissed</span>
        )}
      </div>
    </div>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>(load);
  const [input, setInput] = useState("");
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const createTask = useCreateTask();
  const updateTask = useUpdateTask();
  const createEvent = useCreateEvent();
  const startTimer = useStartTimer();
  const createNote = useCreateNote();
  const router = useRouter();
  const hasTables = useFeature("tables");
  const hasNotes = useFeature("notes");
  const canReview = hasTables || hasNotes;
  const { openTask } = useOpenTask();
  const busy = turns.some((t) => t.role === "assistant" && t.streaming);
  const [canSpeak] = useState(canRecordVoice);
  const { data: status } = useAssistantStatus();
  const qc = useQueryClient();
  const [deepOn, toggleDeep] = useStoredSwitch(DEEP_KEY);
  const [readAloud, toggleReadAloud] = useStoredSwitch(READ_ALOUD_KEY);
  const speaker = useSpeaker();
  const budgetReached = status?.budget === "reached";
  const deepAllowed = status?.budget === "ok";
  const viewportStyle = useVisibleViewportStyle(); // keeps the message box above the phone keyboard
  useLockPageScrollOnPhones();
  // What was said goes into the box (after anything already typed) so it can be checked before sending.
  const voice = useVoiceInput((text) => setInput((typed) => (typed.trim() ? `${typed.trimEnd()} ${text}` : text)));

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns));
    } catch {
      /* storage full or blocked: the conversation just won't survive a reload */
    }
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [turns]);
  useEffect(() => {
    if (voice.state === "idle") inputRef.current?.focus();
  }, [voice.state]);
  useEffect(() => () => abort.current?.abort(), []);

  const patchLast = useCallback((fn: (t: Extract<Turn, { role: "assistant" }>) => Extract<Turn, { role: "assistant" }>) => {
    setTurns((all) => {
      const last = all[all.length - 1];
      return last?.role === "assistant" ? [...all.slice(0, -1), fn(last)] : all;
    });
  }, []);

  async function ask(text: string) {
    const question = text.trim();
    if (!question || busy || budgetReached) return;
    speaker.stop();
    if (readAloud) speaker.unlock(); // this tap lets the phone read the answer when it arrives
    const answerIndex = turns.length + 1;
    let answer = "";
    let failed = false;
    const history = toHistory([...turns, { role: "user", text: question }]);
    setTurns((all) => [...all, { role: "user", text: question }, { role: "assistant", text: "", actions: [], streaming: true, status: "Thinking…" }]);
    setInput("");
    abort.current = new AbortController();
    const onEvent = (e: AssistantStreamEvent) => {
      if (e.type === "text") {
        answer += e.delta;
        patchLast((t) => ({ ...t, text: t.text + e.delta, status: undefined }));
      } else if (e.type === "status") patchLast((t) => ({ ...t, status: e.text }));
      else if (e.type === "deep") patchLast((t) => ({ ...t, deep: true }));
      else if (e.type === "action") patchLast((t) => ({ ...t, actions: [...t.actions, { action: e.action, state: "pending" }] }));
      else if (e.type === "error") {
        failed = true;
        patchLast((t) => ({ ...t, error: e.message }));
      }
    };
    const signal = abort.current.signal;
    try {
      await streamAssistant(history, onEvent, signal, deepOn && deepAllowed);
    } catch (err) {
      failed = true;
      if (!signal.aborted) patchLast((t) => ({ ...t, error: err instanceof Error ? err.message : "Something went wrong." }));
    } finally {
      patchLast((t) => ({ ...t, streaming: false, status: undefined }));
      qc.invalidateQueries({ queryKey: ["assistant", "status"] }); // budget may have moved
      if (readAloud && answer.trim() && !failed && !signal.aborted) speaker.speak(`turn-${answerIndex}`, answer);
    }
  }

  function setActionState(turnIndex: number, actionId: string, state: ActionState, result?: string) {
    setTurns((all) =>
      all.map((t, i) => (i === turnIndex && t.role === "assistant" ? { ...t, actions: t.actions.map((a) => (a.action.id === actionId ? { ...a, state, result } : a)) } : t)),
    );
  }

  /**
   * Confirming runs the normal API calls, so all the usual permission checks apply.
   * mutateAsync, not mutate: mutate's per-call callbacks only fire for the latest call on a hook, so confirming
   * several cards quickly left the earlier ones stuck on "Applying…" although they were saved.
   */
  async function apply(turnIndex: number, action: AssistantAction) {
    setActionState(turnIndex, action.id, "applying");
    let open: (() => void) | undefined; // after it's marked done, so a navigation hiccup never shows a saved change as failed
    try {
      switch (action.type) {
        case "create_task": {
          const { dueAt, ...rest } = action.input;
          const task = await createTask.mutateAsync({ ...rest, ...(dueAt && { dueAt: new Date(dueAt) }) });
          open = () => openTask(task.id);
          break;
        }
        case "update_task": {
          const { dueAt, ...rest } = action.patch;
          const patch = { ...rest, ...(dueAt !== undefined && { dueAt: dueAt === null ? null : new Date(dueAt) }) };
          await updateTask.mutateAsync({ id: action.taskId, patch });
          break;
        }
        case "schedule_block":
          await createEvent.mutateAsync({ ...action.input, startAt: new Date(action.input.startAt), endAt: new Date(action.input.endAt) });
          break;
        case "start_timer":
          await startTimer.mutateAsync(action.input);
          break;
        case "create_note": {
          const note = await createNote.mutateAsync({ ...action.input, id: newId() });
          open = () => router.push(`/notes/${note.id}`);
          break;
        }
      }
      setActionState(turnIndex, action.id, "done");
    } catch (e) {
      return setActionState(turnIndex, action.id, "failed", e instanceof Error ? e.message : undefined);
    }
    open?.();
  }

  return (
    <aside className="animate-slide-in fixed inset-y-0 right-0 z-40 flex w-[440px] max-w-full flex-col border-l border-border bg-surface shadow-2xl" style={viewportStyle} aria-label="Zing Planner assistant">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <Sparkles className="size-4 text-accent" />
        <h2 className="text-sm font-semibold">Ask Zing</h2>
        <span className="ml-auto" />
        {speaker.supported && (
          <button
            onClick={() => {
              if (readAloud) speaker.stop();
              toggleReadAloud();
            }}
            className={cn("rounded-md p-1.5 hover:bg-foreground/5", readAloud ? "text-accent" : "text-muted hover:text-foreground")}
            aria-pressed={readAloud}
            aria-label="Read answers aloud"
            title={readAloud ? "Reading answers aloud (tap to turn off)" : "Read answers aloud"}
          >
            {readAloud ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>
        )}
        {turns.length > 0 && (
          <button
            onClick={() => {
              abort.current?.abort();
              speaker.stop();
              setTurns([]);
            }}
            className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground"
            aria-label="New conversation"
            title="New conversation"
          >
            <RotateCcw className="size-4" />
          </button>
        )}
        <button onClick={onClose} className="rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Close assistant">
          <X className="size-4" />
        </button>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4" aria-live="polite">
        {!turns.length && (
          <div className="pt-6">
            <p className="text-lg font-semibold">How can I help?</p>
            <p className="mt-1 text-sm text-muted">
                {canReview
                  ? "I can look through your tasks, calendar, time, tables, notes and files, review them, write strategy documents, and suggest changes for you to confirm."
                  : "I can look through your tasks, calendar and time, and suggest changes for you to confirm."}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {[...SUGGESTIONS, ...(canReview ? REVIEW_SUGGESTIONS : [])].map((s) => (
                <button key={s} onClick={() => ask(s)} className="rounded-lg border border-border px-3 py-2 text-left text-sm hover:border-accent hover:bg-accent/5">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((t, i) =>
          t.role === "user" ? (
            <div key={i} className="ml-10 rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-sm text-accent-foreground">
              <p className="whitespace-pre-wrap">{t.text}</p>
            </div>
          ) : (
            <div key={i} className="space-y-2">
              {t.deep && (
                <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-accent">
                  <Brain className="size-3.5" /> Thinking harder
                </p>
              )}
              {t.text && <RichText text={t.text} />}
              {t.text && !t.streaming && speaker.supported && (
                <button
                  onClick={() => (speaker.speaking === `turn-${i}` ? speaker.stop() : speaker.speak(`turn-${i}`, t.text))}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted hover:bg-foreground/5 hover:text-foreground"
                >
                  {speaker.speaking === `turn-${i}` ? (
                    <>
                      <Square className="size-3" fill="currentColor" /> Stop reading
                    </>
                  ) : (
                    <>
                      <Volume2 className="size-3.5" /> Read aloud
                    </>
                  )}
                </button>
              )}
              {t.status && (
                <p className="inline-flex items-center gap-2 text-xs text-muted">
                  <Loader2 className="size-3.5 animate-spin" /> {t.status}
                </p>
              )}
              {t.actions.map((a) => (
                <ActionCard key={a.action.id} item={a} onApply={() => apply(i, a.action)} onDismiss={() => setActionState(i, a.action.id, "dismissed")} />
              ))}
              {t.error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{t.error}</p>}
            </div>
          ),
        )}
      </div>

      {budgetReached ? (
        <p className="shrink-0 border-t border-border bg-danger/10 px-4 py-2.5 text-xs text-danger">
          Zing has used this month&apos;s AI budget for your company. It&apos;s back on the 1st, or ask your admin about raising the limit.
        </p>
      ) : (
        status?.budget === "warning" &&
        status.budgetUsage && (
          <p className="shrink-0 border-t border-border bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-400">
            Your company has used ${status.budgetUsage.usedUsd.toFixed(2)} of this month&apos;s ${status.budgetUsage.limitUsd.toFixed(2)} AI budget. Zing
            pauses at the limit, and the stronger model is off until next month.
          </p>
        )
      )}
      <form
        className="shrink-0 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-xl border border-border bg-background px-3 py-2 focus-within:border-accent">
          {voice.state === "idle" ? (
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                voice.clearError();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask(input);
                }
              }}
              placeholder={canReview ? "Ask about your work, tables or notes…" : "Ask about your tasks, calendar or time…"}
              aria-label="Ask Zing"
              disabled={budgetReached}
              className="max-h-32 min-h-6 flex-1 resize-none bg-transparent py-0.5 text-sm placeholder:text-muted focus:outline-none"
            />
          ) : (
            <p role="status" className="flex min-h-6 flex-1 items-center gap-2 py-0.5 text-sm text-muted">
              {voice.state === "recording" ? (
                <>
                  <span className="size-2 animate-pulse rounded-full bg-danger" />
                  Listening… {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, "0")}
                </>
              ) : (
                <>
                  <Loader2 className="size-3.5 animate-spin" /> Writing down what you said…
                </>
              )}
            </p>
          )}
          {voice.state === "recording" ? (
            <>
              <button type="button" onClick={voice.cancel} className="rounded-lg p-1.5 text-muted hover:bg-foreground/10" aria-label="Cancel recording">
                <X className="size-3.5" />
              </button>
              <button type="button" onClick={voice.stop} className="rounded-lg bg-accent p-1.5 text-accent-foreground" aria-label="Done speaking">
                <Check className="size-3.5" />
              </button>
            </>
          ) : busy ? (
            <button type="button" onClick={() => abort.current?.abort()} className="rounded-lg bg-foreground/10 p-1.5" aria-label="Stop">
              <Square className="size-3.5" fill="currentColor" />
            </button>
          ) : (
            <>
              {canSpeak && (
                <button
                  type="button"
                  onClick={voice.start}
                  disabled={voice.state !== "idle" || budgetReached}
                  className="rounded-lg p-1.5 text-muted hover:bg-foreground/10 hover:text-foreground disabled:opacity-30"
                  aria-label="Speak"
                  title="Speak (Indonesian, English or both)"
                >
                  <Mic className="size-3.5" />
                </button>
              )}
              <button type="submit" disabled={!input.trim() || voice.state !== "idle" || budgetReached} className="rounded-lg bg-accent p-1.5 text-accent-foreground disabled:opacity-30" aria-label="Send">
                <ArrowUp className="size-3.5" />
              </button>
            </>
          )}
        </div>
        {voice.error && <p className="mt-1.5 px-1 text-[11px] text-danger">{voice.error}</p>}
        <div className="mt-1.5 flex items-center gap-2 px-1">
          <p className="min-w-0 flex-1 text-[11px] text-muted">AI can make mistakes. Nothing changes until you confirm.</p>
          {status?.deepModel && (
            <button
              type="button"
              onClick={toggleDeep}
              disabled={!deepAllowed}
              aria-pressed={deepOn && deepAllowed}
              title={
                deepAllowed
                  ? "Use the stronger model for every answer (slower, costs more). Reviews and strategy documents use it anyway."
                  : "Off while your company is near its monthly AI budget"
              }
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] disabled:opacity-40",
                deepOn && deepAllowed ? "border-accent bg-accent/10 text-accent" : "border-border text-muted hover:text-foreground",
              )}
            >
              <Brain className="size-3" /> Think harder
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}

/** Mounts the assistant panel; ⌘J / Ctrl+J toggles it from anywhere. Hidden when the API has no OpenAI key. */
export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const { data: status } = useAssistantStatus();
  const enabled = !!status?.enabled;
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((o) => !o), []);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggle();
      }
      if (e.key === "Escape" && open) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, open, toggle]);

  return (
    <AssistantContext.Provider value={{ toggle, enabled }}>
      {children}
      {enabled && open && <Panel onClose={() => setOpen(false)} />}
    </AssistantContext.Provider>
  );
}
