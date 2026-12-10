"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Text size, per device (a phone may want Large, a big monitor Default). Scales every text size through
 * `--font-scale` (see globals.css); spacing and layout stay as they are.
 */
export const TEXT_SIZES = [
  { id: "default", label: "Default", scale: 1 },
  { id: "large", label: "Large", scale: 1.125 },
  { id: "larger", label: "Larger", scale: 1.25 },
  { id: "largest", label: "Largest", scale: 1.375 },
] as const;

export type TextSize = (typeof TEXT_SIZES)[number]["id"];

const KEY = "zing.text-size";

/** Runs in <head> before the first paint, so the app never flashes at the default size. */
export const TEXT_SIZE_SCRIPT = `try{var s=${JSON.stringify(Object.fromEntries(TEXT_SIZES.map((t) => [t.id, t.scale])))}[localStorage.getItem(${JSON.stringify(KEY)})];if(s)document.documentElement.style.setProperty("--font-scale",String(s))}catch(e){}`;

function read(): TextSize {
  try {
    const stored = localStorage.getItem(KEY);
    return TEXT_SIZES.some((t) => t.id === stored) ? (stored as TextSize) : "default";
  } catch {
    return "default";
  }
}

function apply(size: TextSize) {
  document.documentElement.style.setProperty("--font-scale", String(TEXT_SIZES.find((t) => t.id === size)!.scale));
}

export function useTextSize() {
  const [size, setSize] = useState<TextSize>("default");
  useEffect(() => {
    setSize(read());
    // Another tab changed it: follow along.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const next = read();
      setSize(next);
      apply(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const change = useCallback((next: TextSize) => {
    setSize(next);
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Private mode: still applies until the page is reloaded.
    }
  }, []);

  return [size, change] as const;
}
