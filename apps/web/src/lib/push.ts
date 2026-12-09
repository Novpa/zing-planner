"use client";

import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PushStatusDTO } from "@orbit/shared";
import { api } from "./api";

/**
 * What this browser can do about system notifications:
 * - unsupported: no Web Push here
 * - ios-install: iPhone/iPad Safari, which only allows it for apps added to the Home Screen
 * - blocked: the person (or the browser) denied permission; fixed in browser settings
 * - off / on: whether this device is registered for Zing Planner's pushes
 */
export type DevicePushState = "loading" | "unsupported" | "ios-install" | "blocked" | "off" | "on";

export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** "Chrome on macOS" etc., so people can tell their devices apart in Settings. */
export function deviceLabel() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || isIOS() ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "device";
  return `${browser} on ${os}`;
}

function base64UrlToBytes(value: string) {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

export function usePushStatus() {
  return useQuery({ queryKey: ["push"], queryFn: () => api<PushStatusDTO>("/push") });
}

async function register(publicKey: string) {
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) }));
  const json = sub.toJSON();
  await api("/push/subscriptions", { method: "POST", json: { endpoint: json.endpoint, keys: json.keys, deviceLabel: deviceLabel() } });
}

/** This device's notification state, plus turning it on/off. */
export function useDevicePush() {
  const qc = useQueryClient();
  const { data: status } = usePushStatus();
  const [state, setState] = useState<DevicePushState>("loading");
  const [endpoint, setEndpoint] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!pushSupported()) return setState(isIOS() && !isStandalone() ? "ios-install" : "unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    setEndpoint(sub?.endpoint ?? null);
    setState(sub && Notification.permission === "granted" ? "on" : "off");
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enable = useMutation({
    mutationFn: async () => {
      if (!status?.publicKey) throw new Error("Notifications aren't set up on the server yet");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error(permission === "denied" ? "Notifications are blocked for Zing Planner in this browser" : "Permission wasn't granted");
      await register(status.publicKey);
    },
    meta: { successToast: "Notifications turned on for this device" },
    onSettled: async () => {
      await refresh();
      qc.invalidateQueries({ queryKey: ["push"] });
    },
  });

  const disable = useMutation({
    mutationFn: async () => {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api("/push/subscriptions/remove", { method: "POST", json: { endpoint: sub.endpoint } }).catch(() => {});
        await sub.unsubscribe();
      }
    },
    meta: { successToast: "Notifications turned off for this device" },
    onSettled: async () => {
      await refresh();
      qc.invalidateQueries({ queryKey: ["push"] });
    },
  });

  return { state, endpoint, enable, disable };
}

export function useSendTestPush() {
  return useMutation({ mutationFn: () => api<{ sent: number }>("/push/test", { method: "POST" }), meta: { successToast: "Test notification sent" } });
}

export function useRemoveDevice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/push/devices/${id}`, { method: "DELETE" }),
    meta: { successToast: "Device removed" },
    onSettled: () => qc.invalidateQueries({ queryKey: ["push"] }),
  });
}

/**
 * On every app load: (re)install the service worker so notification buttons work, and if this device
 * already allowed notifications, make sure the server still has it (e.g. after a database reset).
 */
export function useKeepPushRegistered(enabled: boolean) {
  const { data: status } = usePushStatus();
  useEffect(() => {
    if (!enabled || !pushSupported() || !status?.enabled || !status.publicKey) return;
    void (async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        // Only refresh an existing subscription; turning notifications on is always the person's choice.
        const sub = Notification.permission === "granted" ? await reg.pushManager.getSubscription() : null;
        if (sub) {
          const json = sub.toJSON();
          await api("/push/subscriptions", { method: "POST", json: { endpoint: json.endpoint, keys: json.keys, deviceLabel: deviceLabel() } });
        }
      } catch {
        /* best effort */
      }
    })();
  }, [enabled, status?.enabled, status?.publicKey]);
}
