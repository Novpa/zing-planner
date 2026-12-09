"use client";

/**
 * Short "it worked" / "it failed" messages (see components/toaster.tsx). Failed requests show one automatically
 * (components/providers.tsx); call these directly for anything else, e.g. "Link copied".
 */
export type ToastKind = "success" | "error" | "info";

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

let next = 1;
const listeners = new Set<(t: ToastMessage) => void>();

function show(kind: ToastKind, text: string) {
  const message = { id: next++, kind, text };
  listeners.forEach((fn) => fn(message));
}

export const toast = {
  success: (text: string) => show("success", text),
  error: (text: string) => show("error", text),
  info: (text: string) => show("info", text),
};

export function onToast(fn: (t: ToastMessage) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
