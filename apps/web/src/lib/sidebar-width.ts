"use client";

import { useCallback, useEffect, useState } from "react";

const KEY = "orbit.sidebar-width.v1";
export const SIDEBAR_DEFAULT = 224;
export const SIDEBAR_MIN = 192;
export const SIDEBAR_MAX = 420;

export const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));

/** The desktop sidebar's width on this device (dragged by its edge). Starts at the default until storage is read, so the server render matches. */
export function useSidebarWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(SIDEBAR_DEFAULT);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(KEY));
      if (saved) setWidth(clampSidebar(saved));
    } catch {
      /* private mode / blocked storage: keep the default */
    }
  }, []);
  const save = useCallback((w: number) => {
    const next = clampSidebar(w);
    setWidth(next);
    try {
      localStorage.setItem(KEY, String(next));
    } catch {
      /* not persisted, still applied for this session */
    }
  }, []);
  return [width, save];
}
