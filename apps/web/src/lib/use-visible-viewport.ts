"use client";

import { useEffect, useState, type CSSProperties } from "react";

/**
 * For a full-height fixed panel: an inline style that keeps it inside the part of the screen the
 * on-screen keyboard leaves visible, so the message box at its bottom stays in view. Phones don't
 * shrink the page for the keyboard (iPhone at all, Android only the visual viewport), so a plain
 * `inset-y-0` panel ends up with its bottom half behind the keyboard. Undefined when nothing is
 * covered or the user has pinch-zoomed, so the panel's own classes apply.
 */
export function useVisibleViewportStyle(): CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const covered = window.innerHeight - vv.height > 1 || vv.offsetTop > 0;
      const next = covered && vv.scale <= 1.01 ? { top: Math.round(vv.offsetTop), height: Math.round(vv.height) } : null;
      setBox((prev) => (prev?.top === next?.top && prev?.height === next?.height ? prev : next));
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  return box ? { top: box.top, height: box.height, bottom: "auto" } : undefined;
}

/** While mounted on a phone-width screen, the page behind a full-screen panel doesn't scroll. */
export function useLockPageScrollOnPhones() {
  useEffect(() => {
    if (!window.matchMedia("(max-width: 639px)").matches) return;
    const saved = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = saved;
    };
  }, []);
}
