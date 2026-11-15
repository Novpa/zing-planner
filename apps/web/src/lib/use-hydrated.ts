"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * False on the server and during hydration, true right after. Gate anything that differs between the
 * server and this browser (keyboard, timezone, locale) on it, or React reports a hydration mismatch (#418).
 */
export const useHydrated = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
