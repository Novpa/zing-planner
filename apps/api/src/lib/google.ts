import { env } from "./env";

/** The subset of a Google Calendar event we read and write. */
export interface GoogleEvent {
  description?: string;
  id: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  htmlLink?: string;
  updated?: string;
  eventType?: string;
  /** Google's event color ("1".."11"); absent = calendar default */
  colorId?: string | null;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string> };
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
}

/** Thrown for non-2xx Google responses; `status` drives retry / resync decisions. */
export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
  ) {
    super(`Google API ${status}: ${reason}`);
  }
}

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"];
/** Optional, asked for only when someone turns on "copy my notes to Drive": access to files Zing Planner creates, nothing else. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

let fetchImpl: typeof fetch = (...args) => fetch(...args);
/** Tests: route Google HTTP calls to a fake. */
export function setGoogleFetchForTests(fake: typeof fetch | undefined) {
  fetchImpl = fake ?? ((...args) => fetch(...args));
}

export const googleConfigured = () => !!(env.googleClientId && env.googleClientSecret);
export const googleRedirectUri = () => `${env.webOrigin}/api/v1/integrations/google/callback`;

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string | { message?: string; status?: string }; error_description?: string } | null;
    const reason = typeof body?.error === "string" ? body.error : (body?.error?.status ?? body?.error?.message ?? res.statusText);
    throw new GoogleApiError(res.status, String(reason));
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/**
 * Google's consent screen. No login hint: the Google account to connect (usually a personal Gmail)
 * is often different from the Zing Planner login email, so people always pick it themselves.
 */
export function authUrl(state: string, { drive = false } = {}) {
  const params = new URLSearchParams({
    client_id: env.googleClientId!,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: [...GOOGLE_SCOPES, ...(drive ? [DRIVE_SCOPE] : [])].join(" "),
    access_type: "offline", // we need a refresh token for background sync
    prompt: "select_account consent", // always show the account picker; always return a refresh token
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${params}`;
}

const form = (data: Record<string, string>) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(data).toString(),
});

export const exchangeCode = (code: string) =>
  call<TokenResponse>(TOKEN_URL, form({ code, client_id: env.googleClientId!, client_secret: env.googleClientSecret!, redirect_uri: googleRedirectUri(), grant_type: "authorization_code" }));

export const refreshAccessToken = (refreshToken: string) =>
  call<TokenResponse>(TOKEN_URL, form({ refresh_token: refreshToken, client_id: env.googleClientId!, client_secret: env.googleClientSecret!, grant_type: "refresh_token" }));

export const revokeToken = (token: string) => call<void>(`${REVOKE_URL}?${new URLSearchParams({ token })}`, { method: "POST" });

/** Email from the id_token we just received directly from Google over TLS (so no signature check needed). */
export function emailFromIdToken(idToken: string | undefined): string | null {
  try {
    const payload = JSON.parse(Buffer.from(idToken!.split(".")[1], "base64url").toString("utf8")) as { email?: string };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

const auth = (accessToken: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${accessToken}`, ...extra });
const cal = (calendarId: string) => `${API}/calendars/${encodeURIComponent(calendarId)}`;

export function listEvents(accessToken: string, calendarId: string, params: Record<string, string>) {
  return call<{ items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string }>(`${cal(calendarId)}/events?${new URLSearchParams(params)}`, {
    headers: auth(accessToken),
  });
}

export const insertEvent = (accessToken: string, calendarId: string, event: Partial<GoogleEvent>) =>
  call<GoogleEvent>(`${cal(calendarId)}/events`, { method: "POST", headers: auth(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify(event) });

export const patchEvent = (accessToken: string, calendarId: string, id: string, event: Partial<GoogleEvent>) =>
  call<GoogleEvent>(`${cal(calendarId)}/events/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: auth(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify(event),
  });

export const deleteEvent = (accessToken: string, calendarId: string, id: string) =>
  call<void>(`${cal(calendarId)}/events/${encodeURIComponent(id)}`, { method: "DELETE", headers: auth(accessToken) });

export const watchEvents = (accessToken: string, calendarId: string, channel: { id: string; token: string; address: string }) =>
  call<{ resourceId: string; expiration: string }>(`${cal(calendarId)}/events/watch`, {
    method: "POST",
    headers: auth(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify({ ...channel, type: "web_hook", params: { ttl: "604800" } }),
  });

export const stopChannel = (accessToken: string, id: string, resourceId: string) =>
  call<void>(`${API}/channels/stop`, { method: "POST", headers: auth(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify({ id, resourceId }) });

// ---------- Drive (notes copies)

export interface DriveFile {
  id: string;
  webViewLink?: string;
}

const FOLDER = "application/vnd.google-apps.folder";
const DOC = "application/vnd.google-apps.document";

/** Metadata + HTML in one request; Drive converts the HTML into a Google Doc. */
function multipart(metadata: object, html: string) {
  const boundary = `orbit${Math.random().toString(36).slice(2)}`;
  const body = [`--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(metadata), `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "", html, `--${boundary}--`, ""].join("\r\n");
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

export const createDriveFolder = (accessToken: string, name: string, parentId?: string) =>
  call<DriveFile>(`${DRIVE}?fields=id,webViewLink`, {
    method: "POST",
    headers: auth(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parentId && { parents: [parentId] }) }),
  });

export function createDriveDoc(accessToken: string, name: string, parentId: string, html: string) {
  const { body, contentType } = multipart({ name, mimeType: DOC, parents: [parentId] }, html);
  return call<DriveFile>(`${DRIVE_UPLOAD}?uploadType=multipart&fields=id,webViewLink`, { method: "POST", headers: auth(accessToken, { "Content-Type": contentType }), body });
}

/** Replace a Doc's content (and rename/move it). */
export function updateDriveDoc(accessToken: string, id: string, { name, html, addParent, removeParent }: { name: string; html: string; addParent?: string; removeParent?: string }) {
  const { body, contentType } = multipart({ name }, html);
  const move = new URLSearchParams({ uploadType: "multipart", fields: "id", ...(addParent && { addParents: addParent }), ...(removeParent && { removeParents: removeParent }) });
  return call<DriveFile>(`${DRIVE_UPLOAD}/${encodeURIComponent(id)}?${move}`, { method: "PATCH", headers: auth(accessToken, { "Content-Type": contentType }), body });
}

/** Rename, move, trash or untrash a file or folder. */
export function patchDriveFile(accessToken: string, id: string, changes: { name?: string; trashed?: boolean; addParent?: string; removeParent?: string }) {
  const { addParent, removeParent, ...meta } = changes;
  const move = new URLSearchParams({ fields: "id", ...(addParent && { addParents: addParent }), ...(removeParent && { removeParents: removeParent }) });
  return call<DriveFile>(`${DRIVE}/${encodeURIComponent(id)}?${move}`, { method: "PATCH", headers: auth(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify(meta) });
}

export const getDriveFile = (accessToken: string, id: string) =>
  call<DriveFile & { name?: string; trashed?: boolean }>(`${DRIVE}/${encodeURIComponent(id)}?fields=id,name,webViewLink,trashed`, { headers: auth(accessToken) });
