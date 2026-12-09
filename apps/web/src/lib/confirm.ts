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

export interface ConfirmRequest extends ConfirmOptions {
  id: number;
  resolve: (ok: boolean) => void;
}

let next = 1;
let host: ((r: ConfirmRequest) => void) | null = null;

/** Resolves true when the person confirms, false when they cancel, press Escape or click outside. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => (host ? host({ ...options, id: next++, resolve }) : resolve(false)));
}

export function setConfirmHost(fn: ((r: ConfirmRequest) => void) | null) {
  host = fn;
}
