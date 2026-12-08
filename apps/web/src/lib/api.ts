export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * "expired" only when the API itself says the session is over. A phone waking up with no signal yet, or
 * the server restarting for a deploy, is "unavailable": keep the session and let the request fail instead.
 */
type RefreshResult = "ok" | "expired" | "unavailable";

let refreshing: Promise<RefreshResult> | null = null;

const doRefresh = (): Promise<RefreshResult> =>
  fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" }).then(
    (r) => (r.ok ? "ok" : r.status === 401 ? "expired" : "unavailable"),
    () => "unavailable",
  );

/**
 * One refresh at a time, however many requests hit an expired token concurrently: within this tab, and
 * across tabs (a Web Lock), since all tabs share the session cookie and wake up together after sleep.
 */
function refreshSession(): Promise<RefreshResult> {
  refreshing ??= (async () => (typeof navigator !== "undefined" && navigator.locks ? await navigator.locks.request("zing-session-refresh", doRefresh) : await doRefresh()))().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

let redirecting = false;

/** Session is unrecoverable: clear every session cookie (incl. the routing flag) first, or middleware bounces us back. */
async function redirectToLogin() {
  if (redirecting) return;
  redirecting = true;
  await fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
  window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const doFetch = () =>
    fetch(`/api/v1${path}`, {
      ...rest,
      credentials: "include",
      headers: { ...(json !== undefined && { "Content-Type": "application/json" }), ...headers },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });

  let res = await doFetch();
  const isAuthCall = path.startsWith("/auth/") && path !== "/auth/me";
  if (res.status === 401 && !isAuthCall) {
    const refreshed = await refreshSession();
    if (refreshed === "ok") res = await doFetch();
    else if (refreshed === "unavailable") throw new ApiError(503, "unavailable", "Can't reach Zing Planner right now. Check your connection and try again.");
  }
  if (res.status === 401 && !isAuthCall && typeof window !== "undefined") {
    await redirectToLogin();
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? res.statusText);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
