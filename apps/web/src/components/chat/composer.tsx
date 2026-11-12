"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { SendHorizontal } from "lucide-react";
import { MESSAGE_MAX_LENGTH, parseMessageBody, type PublicUser } from "@orbit/shared";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui";

type Mention = { id: string; name: string };

/** Show stored markup as "@Name" in the textarea, remembering who each name refers to. */
export function toEditable(body: string): { text: string; mentions: Mention[] } {
  const mentions: Mention[] = [];
  const text = parseMessageBody(body)
    .map((p) => {
      if (p.type === "text") return p.text;
      mentions.push({ id: p.userId, name: p.name });
      return `@${p.name}`;
    })
    .join("");
  return { text, mentions };
}

/** Turn "@Name" back into @[Name](id) for names picked from the autocomplete. */
function toMarkup(text: string, mentions: Mention[]) {
  let out = text;
  for (const m of [...mentions].sort((a, b) => b.name.length - a.name.length)) {
    out = out.split(`@${m.name}`).join(`@[${m.name}](${m.id})`);
  }
  return out;
}

export interface ComposerHandle {
  edit: (body: string) => void;
  focus: () => void;
}

export const Composer = forwardRef<
  ComposerHandle,
  {
    placeholder: string;
    people: PublicUser[];
    onSend: (body: string) => void;
    onTyping: () => void;
    /** Called when the user presses ↑ in an empty composer. */
    onEditLast?: () => void;
    editing?: boolean;
    onCancelEdit?: () => void;
  }
>(function Composer({ placeholder, people, onSend, onTyping, onEditLast, editing, onCancelEdit }, ref) {
  const [text, setText] = useState("");
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(ref, () => ({
    edit: (body) => {
      const e = toEditable(body);
      setText(e.text);
      setMentions(e.mentions);
      requestAnimationFrame(() => {
        area.current?.focus();
        area.current?.setSelectionRange(e.text.length, e.text.length);
      });
    },
    focus: () => area.current?.focus(),
  }));

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const suggestions = useMemo(() => {
    if (!query) return [];
    const q = query.text.toLowerCase();
    return people.filter((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q)).slice(0, 6);
  }, [query, people]);

  function updateQuery(value: string, caret: number) {
    const m = value.slice(0, caret).match(/(^|\s)@([\p{L}\p{N}._-]{0,30})$/u);
    setQuery(m ? { start: caret - m[2].length - 1, text: m[2] } : null);
    setHighlight(0);
  }

  function pick(person: PublicUser) {
    if (!query) return;
    const before = text.slice(0, query.start);
    const after = text.slice(query.start + 1 + query.text.length);
    const next = `${before}@${person.name} ${after}`;
    setText(next);
    setMentions((m) => (m.some((x) => x.id === person.id) ? m : [...m, { id: person.id, name: person.name }]));
    setQuery(null);
    const caret = before.length + person.name.length + 2;
    requestAnimationFrame(() => area.current?.setSelectionRange(caret, caret));
  }

  function send() {
    const body = toMarkup(text.trim(), mentions);
    if (!body || body.length > MESSAGE_MAX_LENGTH) return;
    onSend(body);
    setText("");
    setMentions([]);
    setQuery(null);
  }

  return (
    <div className="relative">
      {suggestions.length > 0 && (
        <ul className="absolute bottom-full left-0 z-20 mb-2 w-64 overflow-hidden rounded-xl border border-border bg-surface py-1 shadow-xl" role="listbox">
          {suggestions.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === highlight}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p);
                }}
                className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm", i === highlight && "bg-accent/10")}
              >
                <Avatar name={p.name} color={p.avatarColor} size={20} /> {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={cn("flex items-end gap-2 rounded-xl border bg-surface px-3 py-2 focus-within:border-accent", editing ? "border-warning" : "border-border")}>
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label="Message"
          onBlur={() => setQuery(null)}
          onChange={(e) => {
            setText(e.target.value);
            updateQuery(e.target.value, e.target.selectionStart);
            if (e.target.value.trim()) onTyping();
          }}
          onKeyDown={(e) => {
            if (suggestions.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setHighlight((h) => (h + (e.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pick(suggestions[highlight]);
                return;
              }
              if (e.key === "Escape") {
                setQuery(null);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
            if (e.key === "ArrowUp" && !text && onEditLast) {
              e.preventDefault();
              onEditLast();
            }
            if (e.key === "Escape" && editing) {
              setText("");
              setMentions([]);
              onCancelEdit?.();
            }
          }}
          className="max-h-[200px] min-h-6 flex-1 resize-none bg-transparent py-0.5 text-sm placeholder:text-muted focus:outline-none"
        />
        <button
          onClick={send}
          disabled={!text.trim()}
          className="rounded-lg p-1.5 text-accent transition-opacity hover:bg-accent/10 disabled:opacity-30"
          aria-label={editing ? "Save edit" : "Send message"}
        >
          <SendHorizontal className="size-4" />
        </button>
      </div>
      <p className="mt-1 px-1 text-[11px] text-muted">
        {editing ? (
          <>
            Editing message · <b>Enter</b> to save · <b>Esc</b> to cancel
          </>
        ) : (
          <>
            <b>Enter</b> to send · <b>Shift+Enter</b> new line · <b>@</b> to mention · <b>↑</b> edit last
          </>
        )}
      </p>
    </div>
  );
});
