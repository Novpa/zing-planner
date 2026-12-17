"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, innermost last. Only the top one reacts to Escape/Tab; scroll unlocks when the last closes. */
const stack: HTMLElement[] = [];
let savedOverflow: string | null = null;

/**
 * Modal behaviour for `container` while mounted: moves focus inside, keeps Tab/Shift+Tab inside,
 * closes on Escape, locks page scroll, and returns focus to whatever opened it. Dialogs may nest
 * (e.g. "New space" opened from the mobile menu): the innermost one owns the keyboard.
 */
export function useFocusTrap(container: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    stack.push(el);
    const focusables = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0] ?? el).focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== el) return; // a dialog above us handles it
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return e.preventDefault();
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    if (savedOverflow === null) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }

    return () => {
      document.removeEventListener("keydown", onKey, true);
      stack.splice(stack.indexOf(el), 1);
      if (stack.length === 0 && savedOverflow !== null) {
        document.body.style.overflow = savedOverflow;
        savedOverflow = null;
      }
      // Back where it was, without scrolling (e.g. a table cell that was scrolled to stays where it is).
      opener?.focus?.({ preventScroll: true });
    };
  }, [container, onClose]);
}
