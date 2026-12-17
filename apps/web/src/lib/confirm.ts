"use client";

/** Our own "Are you sure?" dialog instead of the browser's confirm() (see components/confirm-host.tsx). */
export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button, and Cancel gets the focus so Enter doesn't destroy anything. */
  danger?: boolean;
}

export interface ChoiceOptions {
  title: string;
  message?: string;
  choices: { value: string; label: string }[];
  confirmLabel?: string;
}

/** A yes/no question, or (with `choices`) one answer picked from a list. */
export interface ConfirmRequest extends ConfirmOptions {
  id: number;
  choices?: ChoiceOptions["choices"];
  resolve: (answer: boolean | string | null) => void;
}

let next = 1;
let host: ((r: ConfirmRequest) => void) | null = null;

/** Resolves true when the person confirms, false when they cancel, press Escape or click outside. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => (host ? host({ ...options, id: next++, resolve: (a) => resolve(a === true) }) : resolve(false)));
}

/** Resolves the picked choice's value (the first is preselected), or null when cancelled. */
export function chooseDialog<T extends string>(options: ChoiceOptions & { choices: { value: T; label: string }[] }): Promise<T | null> {
  return new Promise((resolve) =>
    host ? host({ ...options, id: next++, resolve: (a) => resolve(typeof a === "string" ? (a as T) : null) }) : resolve(null),
  );
}

export function setConfirmHost(fn: ((r: ConfirmRequest) => void) | null) {
  host = fn;
}
