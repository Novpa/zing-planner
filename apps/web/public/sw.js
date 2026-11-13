/* Orbit service worker: shows push notifications (reminders, mentions, calls) even when no Orbit tab is open,
   and handles their buttons. Plain JS: it runs outside the app bundle. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let msg;
  try {
    msg = event.data.json();
  } catch {
    msg = { title: "Orbit", body: event.data ? event.data.text() : "", url: "/", tag: "orbit" };
  }
  const actions = msg.reminder
    ? [{ action: "snooze", title: "Snooze 10 min" }, ...(msg.reminder.taskId ? [{ action: "done", title: "Mark done" }] : [])]
    : msg.requireInteraction
      ? [{ action: "open", title: "Join" }]
      : [];
  event.waitUntil(
    self.registration.showNotification(msg.title, {
      body: msg.body,
      tag: msg.tag,
      renotify: true, // a re-sent reminder (e.g. after snooze) alerts again
      icon: "/pwa-icon/192",
      badge: "/pwa-icon/badge",
      data: msg,
      actions,
      requireInteraction: !!msg.requireInteraction,
    }),
  );
});

/** Calls the Orbit API with the session cookie; refreshes an expired session once. */
async function api(path, init) {
  const doFetch = () =>
    fetch(`/api/v1${path}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  let res = await doFetch();
  if (res.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" })).ok) res = await doFetch();
  return res;
}

async function openPage(url) {
  const target = new URL(url || "/", self.location.origin).href;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
  if (existing) {
    await existing.focus();
    return existing.navigate ? existing.navigate(target) : undefined;
  }
  return self.clients.openWindow(target);
}

self.addEventListener("notificationclick", (event) => {
  const msg = event.notification.data || {};
  event.notification.close();
  event.waitUntil(
    (async () => {
      if (event.action === "snooze" && msg.reminder) {
        const res = await api("/push/snooze", { method: "POST", body: JSON.stringify({ kind: msg.reminder.kind, targetId: msg.reminder.targetId, minutes: 10 }) });
        if (res.ok) return;
      } else if (event.action === "done" && msg.reminder && msg.reminder.taskId) {
        const res = await api(`/tasks/${msg.reminder.taskId}`, { method: "PATCH", body: JSON.stringify({ status: "DONE" }) });
        if (res.ok) return;
      }
      // Plain click, "Join", or an action that failed (e.g. signed out): open the page.
      await openPage(msg.url);
    })(),
  );
});

// The browser rotated this device's subscription: register the new one so pushes keep arriving.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const options = event.oldSubscription && event.oldSubscription.options;
      if (!options) return;
      const sub = await self.registration.pushManager.subscribe(options);
      const json = sub.toJSON();
      await api("/push/subscriptions", { method: "POST", body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }) });
    })(),
  );
});
