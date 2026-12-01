"use client";

import { useHydrated } from "@/lib/use-hydrated";
import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMe } from "@/lib/auth";
import { isTypingTarget, navFor } from "@/lib/nav";
import { Modal } from "./modal";

const ShortcutsContext = createContext<{ openHelp: () => void }>({ openHelp: () => {} });
export const useShortcuts = () => useContext(ShortcutsContext);

export const modKey = () => (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl");

/** `modKey()` for rendering: the server can't know the keyboard, so it says "Ctrl" until hydration is done. */
export function useModKey() {
  return useHydrated() ? modKey() : "Ctrl";
}

/** `keys` pressed together (combo) or one after another (sequence). */
type Shortcut = { label: string; keys: string[]; sequence?: boolean };

function Keys({ keys, sequence }: Pick<Shortcut, "keys" | "sequence">) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((k, i) => (
        <Fragment key={k + i}>
          {i > 0 && <span className="text-xs text-muted">{sequence ? "then" : "+"}</span>}
          <kbd className="min-w-6 rounded border border-border bg-background px-1.5 py-0.5 text-center text-xs font-medium">{k}</kbd>
        </Fragment>
      ))}
    </span>
  );
}

/** "G then T" style navigation and "?" for the cheat sheet. Never fires while typing or inside a dialog. */
export function ShortcutsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data: me } = useMe();
  const [help, setHelp] = useState(false);
  const pendingG = useRef(0);
  const items = navFor(me);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || document.querySelector('[aria-modal="true"]')) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
        return;
      }
      const key = e.key.toLowerCase();
      if (Date.now() - pendingG.current < 1200) {
        pendingG.current = 0;
        const target = items.find((n) => n.key === key);
        if (target) {
          e.preventDefault();
          router.push(target.href);
        }
        return;
      }
      if (key === "g") pendingG.current = Date.now();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, router]);

  const openHelp = useCallback(() => setHelp(true), []);
  const mod = useModKey();
  const sections: [string, Shortcut[]][] = [
    [
      "General",
      [
        { label: "Command menu", keys: [mod, "K"] },
        { label: "New task", keys: ["N"] },
        { label: "Ask Zing (AI)", keys: [mod, "J"] },
        { label: "Collapse or expand the sidebar", keys: [mod, "\\"] },
        { label: "Show shortcuts", keys: ["?"] },
        { label: "Close panel or dialog", keys: ["Esc"] },
      ],
    ],
    ["Go to", items.map((n) => ({ label: n.label, keys: ["G", n.key.toUpperCase()], sequence: true }))],
    [
      "In chat",
      [
        { label: "Send message", keys: ["Enter"] },
        { label: "New line", keys: ["Shift", "Enter"] },
        { label: "Edit your last message", keys: ["↑"] },
        { label: "Mention someone", keys: ["@"] },
      ],
    ],
  ];

  return (
    <ShortcutsContext.Provider value={{ openHelp }}>
      {children}
      {help && (
        <Modal title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <div className="grid max-h-[70vh] gap-6 overflow-y-auto p-4 sm:grid-cols-2">
            {sections.map(([title, rows]) => (
              <section key={title}>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
                <dl className="space-y-1.5">
                  {rows.map((s) => (
                    <div key={s.label} className="flex items-center justify-between gap-3 text-sm">
                      <dt>{s.label}</dt>
                      <dd>
                        <Keys keys={s.keys} sequence={s.sequence} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Modal>
      )}
    </ShortcutsContext.Provider>
  );
}
