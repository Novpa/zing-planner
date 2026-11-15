"use client";

/** A one-line "did something · Undo" message at the bottom of the screen (see components/undo-bar.tsx). */
export interface UndoMessage {
  id: number;
  text: string;
  onUndo: () => void;
}

let next = 1;
const listeners = new Set<(m: UndoMessage) => void>();

export function showUndo(text: string, onUndo: () => void) {
  const message = { id: next++, text, onUndo };
  listeners.forEach((fn) => fn(message));
}

export function onUndoMessage(fn: (m: UndoMessage) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
