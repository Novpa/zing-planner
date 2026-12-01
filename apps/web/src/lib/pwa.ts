"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { isIOS, isStandalone } from "./push";

/** Installs the service worker on every app load: it shows notifications and the offline page. */
export function useServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* best effort: Zing Planner works without it */
    });
  }, []);
}

// Chrome/Edge/Android offer installing through this event, which can fire before React mounts, so it's caught here.
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // we show our own banner instead of the browser's mini bar
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

const DISMISS_KEY = "orbit.install-dismissed";
const DISMISS_DAYS = 30;

function dismissedRecently() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return !!at && Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/**
 * Whether to offer installing Zing Planner on this device, and how:
 * - "prompt": the browser can install it with one tap (Android Chrome, Edge…)
 * - "ios": iPhone/iPad, installed by hand with Share → Add to Home Screen
 * - null: already installed, not possible here, or recently dismissed
 */
export function useInstallOffer() {
  const promptReady = useSyncExternalStore(subscribe, () => deferred !== null, () => false);
  const [mode, setMode] = useState<"prompt" | "ios" | null>(null);
  const [hidden, setHidden] = useState(true); // until storage is read, so the server render matches

  useEffect(() => {
    if (isStandalone() || dismissedRecently()) return setMode(null);
    setHidden(false);
    setMode(promptReady ? "prompt" : isIOS() ? "ios" : null);
  }, [promptReady]);

  const install = useCallback(async () => {
    if (!deferred) return;
    const event = deferred;
    deferred = null;
    await event.prompt();
    await event.userChoice.catch(() => null);
    notify();
  }, []);

  const dismiss = useCallback(() => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* hidden for this visit only */
    }
    setHidden(true);
  }, []);

  return { mode: hidden ? null : mode, install, dismiss };
}
