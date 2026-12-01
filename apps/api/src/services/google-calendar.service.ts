import { randomBytes, randomUUID } from "node:crypto";
import * as driveNotes from "./drive-notes.service";
import { driveGranted } from "./drive-notes.service";
import jwt from "jsonwebtoken";
import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";
import type { CalendarAccount, Event, User } from "@prisma/client";
import { APP_NAME, EVENT_COLORS, type IntegrationsStatusDTO } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { env } from "../lib/env";
import { HttpError } from "../lib/http";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { getQueue, QUEUES } from "../lib/queue";
import { emitToUser } from "../lib/realtime";
import { asCompany, asSystem } from "../lib/tenant";
import { getCompany, hasFeature } from "./companies.service";
import * as google from "../lib/google";
import type { AccessClaims } from "../lib/tokens";
import { clearReminders, syncEventReminder } from "./reminders.service";

const PROVIDER = "google";
const SOURCE = "google";
const INITIAL_LOOKBACK_DAYS = 30;
const BACKFILL_LIMIT = 200;
const SKIPPED_EVENT_TYPES = new Set(["workingLocation", "birthday"]);
/** Opening Calendar/Today triggers a sync, but not more often than this (several tabs, quick refocus). */
const ON_VIEW_MIN_INTERVAL_MS = 20_000;

const colorFromGoogle = (colorId: string | null | undefined) => EVENT_COLORS.find((c) => c.googleId === colorId)?.hex ?? null;
const googleColorId = (hex: string | null) => EVENT_COLORS.find((c) => c.hex === hex)?.googleId;

export type GoogleJob =
  | { type: "sync"; accountId: string }
  | { type: "push"; eventId: string }
  | { type: "delete"; ownerId: string; externalId: string }
  /** Notes → Google Drive copies (drive-notes.service). */
  | { type: "drive-note"; noteId: string }
  | { type: "drive-all"; accountId: string };

/** How long after an edit the Drive copy is refreshed (edits in between are collapsed into one upload). */
const DRIVE_NOTE_DELAY_MS = 60_000;

// ---------- Status, connect, callback, disconnect

export async function status(auth: AccessClaims): Promise<IntegrationsStatusDTO> {
  const account = await prisma.calendarAccount.findUnique({ where: { userId_provider: { userId: auth.sub, provider: PROVIDER } } });
  return {
    google: {
      configured: google.googleConfigured(),
      connected: !!account,
      email: account?.email ?? null,
      lastSyncedAt: account?.lastSyncedAt?.toISOString() ?? null,
      status: (account?.status as "active" | "error" | undefined) ?? null,
      lastError: account?.lastError ?? null,
      realtime: !!env.googleWebhookBaseUrl,
      drive: {
        granted: !!account && driveGranted(account),
        enabled: !!account?.driveNotes,
        folderUrl: account?.driveRootId ? `https://drive.google.com/drive/folders/${account.driveRootId}` : null,
        syncedAt: account?.driveSyncedAt?.toISOString() ?? null,
        error: account?.driveError ?? null,
      },
    },
  };
}

function assertConfigured() {
  if (!google.googleConfigured()) throw new HttpError(503, "Google Calendar isn't set up on this server yet.", "google_not_configured");
}

/** URL of Google's consent screen. `state` is a short-lived signed token naming the user. */
export async function connectUrl(auth: AccessClaims, { drive = false } = {}) {
  assertConfigured();
  const state = jwt.sign({ purpose: "google-connect", drive, nonce: randomBytes(8).toString("hex") }, env.jwtAccessSecret, { subject: auth.sub, expiresIn: "10m" });
  return google.authUrl(state, { drive });
}

/**
 * Turn the notes → Drive copy on or off. Turning it on needs the Drive permission: if it wasn't granted
 * yet, returns Google's consent URL instead (the callback finishes turning it on).
 * Turning it off stops updates; the copies already in Drive stay there.
 */
export async function setDriveNotes(auth: AccessClaims, enabled: boolean): Promise<{ url: string } | IntegrationsStatusDTO> {
  const account = await prisma.calendarAccount.findUnique({ where: { userId_provider: { userId: auth.sub, provider: PROVIDER } } });
  if (!account) throw new HttpError(404, "Connect Google first", "not_connected");
  if (enabled && !driveGranted(account)) return { url: await connectUrl(auth, { drive: true }) };
  await prisma.calendarAccount.update({ where: { id: account.id }, data: { driveNotes: enabled, driveError: null } });
  if (enabled) await queueGoogleJob({ type: "drive-all", accountId: account.id });
  return status(auth);
}

/**
 * Google redirects here after consent. Returns the path to send the browser to.
 * `sessionUserId` (if the browser is signed in) must match the user the flow was started for.
 */
export async function handleCallback(query: { code?: string; state?: string; error?: string }, sessionUserId?: string): Promise<string> {
  const fail = (reason: string) => `/settings?google=error&reason=${encodeURIComponent(reason)}`;
  if (query.error) return fail(query.error === "access_denied" ? "You cancelled the Google sign-in." : "Google returned an error.");
  if (!query.code || !query.state || !google.googleConfigured()) return fail("The sign-in link was incomplete.");

  let userId: string;
  let wantsDrive = false;
  try {
    const claims = jwt.verify(query.state, env.jwtAccessSecret) as { sub: string; purpose: string; drive?: boolean };
    if (claims.purpose !== "google-connect") throw new Error("wrong purpose");
    userId = claims.sub;
    wantsDrive = !!claims.drive;
  } catch {
    return fail("The sign-in link expired. Please try again.");
  }
  if (sessionUserId && sessionUserId !== userId) return fail("You're signed in as a different Zing Planner user.");

  let tokens: google.TokenResponse;
  try {
    tokens = await google.exchangeCode(query.code);
  } catch (err) {
    console.error("[google] code exchange failed", err instanceof Error ? err.message : err);
    return fail("Couldn't finish connecting to Google.");
  }
  if (!tokens.refresh_token) return fail("Google didn't grant offline access. Please try again.");
  if (!tokens.scope?.includes("calendar.events")) return fail("Calendar access wasn't granted. Tick the calendar permission and try again.");

  const email = google.emailFromIdToken(tokens.id_token) ?? "Google account";
  const scopes = tokens.scope ?? "";
  const drive = scopes.split(" ").includes(google.DRIVE_SCOPE);
  if (wantsDrive && !drive) return fail("Google Drive access wasn't granted. Tick the Drive permission to copy your notes there.");
  const data = {
    scopes,
    ...(wantsDrive && { driveNotes: true, driveError: null }),
    email,
    accessTokenEnc: encryptSecret(tokens.access_token),
    refreshTokenEnc: encryptSecret(tokens.refresh_token),
    tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    syncToken: null,
    status: "active",
    lastError: null,
  };
  const account = await prisma.calendarAccount.upsert({
    where: { userId_provider: { userId, provider: PROVIDER } },
    create: { userId, provider: PROVIDER, ...data },
    update: data,
  });
  await queueGoogleJob({ type: "sync", accountId: account.id });
  if (account.driveNotes && drive) await queueGoogleJob({ type: "drive-all", accountId: account.id });
  return wantsDrive ? "/settings?google=drive" : "/settings?google=connected";
}

export async function disconnect(auth: AccessClaims) {
  const account = await prisma.calendarAccount.findUnique({ where: { userId_provider: { userId: auth.sub, provider: PROVIDER } } });
  if (!account) return;
  try {
    const refresh = decryptSecret(account.refreshTokenEnc);
    if (account.channelId && account.channelResourceId) {
      await google.stopChannel(await accessToken(account), account.channelId, account.channelResourceId).catch(() => {});
    }
    await google.revokeToken(refresh); // Zing Planner loses access at Google too
  } catch (err) {
    console.warn("[google] revoke failed (continuing)", err instanceof Error ? err.message : err);
  }
  // Imported meetings were only copies; Zing Planner's own blocks stay (and stay in Google).
  const imported = await prisma.event.findMany({ where: { ownerId: auth.sub, source: SOURCE }, select: { id: true } });
  await prisma.$transaction([
    prisma.reminder.deleteMany({ where: { kind: "EVENT_START", targetId: { in: imported.map((e) => e.id) } } }),
    prisma.event.deleteMany({ where: { ownerId: auth.sub, source: SOURCE } }),
    prisma.event.updateMany({ where: { ownerId: auth.sub }, data: { externalId: null, externalUrl: null, externalUpdatedAt: null } }),
    prisma.calendarAccount.delete({ where: { id: account.id } }),
  ]);
  emitToUser(auth.sub, "events:changed");
}

/** "Sync now". With `ifStale`, skips the sync if the last one was very recent (used when a calendar view opens). */
export async function syncNow(auth: AccessClaims, { ifStale = false }: { ifStale?: boolean } = {}) {
  const account = await prisma.calendarAccount.findUnique({ where: { userId_provider: { userId: auth.sub, provider: PROVIDER } } });
  if (!account) throw new HttpError(404, "Google Calendar isn't connected", "not_connected");
  const fresh = account.lastSyncedAt && Date.now() - account.lastSyncedAt.getTime() < ON_VIEW_MIN_INTERVAL_MS;
  if (!(ifStale && fresh)) await runSync(account.id);
  return status(auth);
}

// ---------- Jobs

/** Runs Google work in the background (queued with retries when Redis is available, inline otherwise). Never throws. */
export async function queueGoogleJob(job: GoogleJob) {
  if (!google.googleConfigured()) return;
  if (job.type === "drive-note" && !(await prisma.calendarAccount.count({ where: { driveNotes: true } }))) return;
  if (job.type === "push" || job.type === "delete") {
    const ownerId = job.type === "delete" ? job.ownerId : (await prisma.event.findUnique({ where: { id: job.eventId }, select: { ownerId: true } }))?.ownerId;
    if (!ownerId || !(await prisma.calendarAccount.count({ where: { userId: ownerId, provider: PROVIDER } }))) return;
  }
  const queue = getQueue(QUEUES.google);
  if (queue) {
    await queue.add(job.type, job, {
      // Collapse duplicates: one sync per account, and one Drive upload per note per minute however much is typed.
      jobId: job.type === "sync" ? `sync-${job.accountId}` : job.type === "drive-note" ? `drive-note-${job.noteId}` : job.type === "drive-all" ? `drive-all-${job.accountId}` : undefined,
      delay: job.type === "drive-note" ? DRIVE_NOTE_DELAY_MS : undefined,
      attempts: 5,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: true,
      removeOnFail: 1000,
    });
    return;
  }
  await runGoogleJob(job).catch((err) => console.error("[google] job failed", job.type, err instanceof Error ? err.message : err));
}

/** Whose company a job is for (jobs run outside any request), or null when its subject is gone. */
async function jobCompany(job: GoogleJob): Promise<string | null> {
  return asSystem(async () => {
    if (job.type === "sync" || job.type === "drive-all") return (await prisma.calendarAccount.findUnique({ where: { id: job.accountId }, select: { user: { select: { companyId: true } } } }))?.user.companyId ?? null;
    if (job.type === "drive-note") return (await prisma.note.findUnique({ where: { id: job.noteId }, select: { companyId: true } }))?.companyId ?? null;
    if (job.type === "push") return (await prisma.event.findUnique({ where: { id: job.eventId }, select: { companyId: true } }))?.companyId ?? null;
    return (await prisma.user.findUnique({ where: { id: job.ownerId }, select: { companyId: true } }))?.companyId ?? null;
  });
}

/** Runs one job inside its company; skipped when the company has Google switched off (or is paused). */
export async function runGoogleJob(job: GoogleJob) {
  const companyId = await jobCompany(job);
  const company = companyId && (await getCompany(companyId));
  if (!company || company.status !== "ACTIVE" || !hasFeature(company, "google")) return;
  return asCompany(company.id, () => runCompanyJob(job));
}

function runCompanyJob(job: GoogleJob) {
  if (job.type === "sync") return runSync(job.accountId);
  if (job.type === "drive-note") return driveNotes.syncNoteEverywhere(job.noteId);
  if (job.type === "drive-all") return driveNotes.syncAccount(job.accountId);
  if (job.type === "push") return pushEvent(job.eventId);
  return pushDelete(job.ownerId, job.externalId);
}

/** Scheduler entry point: queue an incremental sync for every connected account. */
/** "Update now" in Settings: a full pass of your Drive copy, right away. */
export async function syncDriveNow(auth: AccessClaims) {
  const account = await prisma.calendarAccount.findUnique({ where: { userId_provider: { userId: auth.sub, provider: PROVIDER } } });
  if (!account?.driveNotes) throw new HttpError(409, "Turn on the Drive copy first", "drive_off");
  await driveNotes.syncAccount(account.id);
}

/** People whose company has Google turned on (and isn't paused). */
const googleCompanies = { company: { status: "ACTIVE", features: { has: "google" } } } as const;

/** Scheduler entry point (hourly): full pass over everyone's Drive copy, e.g. after spaces changed privacy. */
export async function queueDriveAll() {
  if (!google.googleConfigured()) return;
  const accounts = await prisma.calendarAccount.findMany({ where: { provider: PROVIDER, driveNotes: true, user: googleCompanies }, select: { id: true } });
  for (const a of accounts) await queueGoogleJob({ type: "drive-all", accountId: a.id });
}

export async function queueSyncAll() {
  if (!google.googleConfigured()) return;
  const accounts = await prisma.calendarAccount.findMany({ where: { provider: PROVIDER, user: googleCompanies }, select: { id: true } });
  for (const a of accounts) await queueGoogleJob({ type: "sync", accountId: a.id });
}

// ---------- Tokens

async function markError(accountId: string, message: string) {
  await prisma.calendarAccount.update({ where: { id: accountId }, data: { status: "error", lastError: message } }).catch(() => {});
}

/** A valid access token, refreshed when it's about to expire. */
export const googleAccessToken = (account: CalendarAccount) => accessToken(account);
async function accessToken(account: CalendarAccount): Promise<string> {
  if (account.tokenExpiresAt.getTime() - Date.now() > 60_000) return decryptSecret(account.accessTokenEnc);
  try {
    const t = await google.refreshAccessToken(decryptSecret(account.refreshTokenEnc));
    await prisma.calendarAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEnc: encryptSecret(t.access_token),
        tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
        ...(t.refresh_token && { refreshTokenEnc: encryptSecret(t.refresh_token) }),
      },
    });
    return t.access_token;
  } catch (err) {
    if (err instanceof google.GoogleApiError && err.reason === "invalid_grant") {
      await markError(account.id, "Google access was revoked or expired. Reconnect Google Calendar.");
    }
    throw err;
  }
}

// ---------- Sync: Google → Zing Planner

let syncing = new Set<string>();

export async function runSync(accountId: string) {
  if (syncing.has(accountId)) return; // one sync per account at a time (per instance)
  syncing.add(accountId);
  try {
    const account = await prisma.calendarAccount.findUnique({ where: { id: accountId }, include: { user: true } });
    if (!account) return;
    const token = await accessToken(account);
    const changed = await pullChanges(account, account.user, token);
    const pushed = await backfillPush(account.user.id);
    await ensureWatch(account, token);
    await prisma.calendarAccount.update({ where: { id: account.id }, data: { lastSyncedAt: new Date(), status: "active", lastError: null } });
    if (changed || pushed) emitToUser(account.userId, "events:changed");
  } catch (err) {
    const message = err instanceof google.GoogleApiError ? `Google said: ${err.reason} (${err.status})` : "Sync failed";
    console.error("[google] sync failed", accountId, err instanceof Error ? err.message : err);
    const current = await prisma.calendarAccount.findUnique({ where: { id: accountId }, select: { lastError: true } });
    if (!current?.lastError?.startsWith("Google access was revoked")) await markError(accountId, message);
    throw err;
  } finally {
    syncing.delete(accountId);
  }
}

/** Test hook: forget in-flight syncs. */
export const resetGoogleSyncState = () => (syncing = new Set());

async function pullChanges(account: CalendarAccount, user: User, token: string): Promise<number> {
  let syncToken = account.syncToken;
  if (!syncToken) {
    // Full sync: previous imported copies are replaced by what Google has now.
    await prisma.event.deleteMany({ where: { ownerId: user.id, source: SOURCE } });
  }
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;
  let changed = 0;
  do {
    const params: Record<string, string> = { singleEvents: "true", showDeleted: "true", maxResults: "250" };
    if (syncToken) params.syncToken = syncToken;
    else params.timeMin = addDays(new Date(), -INITIAL_LOOKBACK_DAYS).toISOString();
    if (pageToken) params.pageToken = pageToken;

    let page: Awaited<ReturnType<typeof google.listEvents>>;
    try {
      page = await google.listEvents(token, account.calendarId, params);
    } catch (err) {
      if (err instanceof google.GoogleApiError && err.status === 410 && syncToken) {
        // Google expired our sync token: start over with a full sync.
        await prisma.calendarAccount.update({ where: { id: account.id }, data: { syncToken: null } });
        return pullChanges({ ...account, syncToken: null }, user, token);
      }
      throw err;
    }
    for (const item of page.items ?? []) if (await applyInbound(item, user)) changed++;
    pageToken = page.nextPageToken;
    nextSyncToken = page.nextSyncToken ?? nextSyncToken;
  } while (pageToken);

  await prisma.calendarAccount.update({ where: { id: account.id }, data: { syncToken: nextSyncToken ?? syncToken } });
  return changed;
}

function safeTz(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Google start/end → Zing Planner times. All-day dates become midnight in the user's timezone (end exclusive). */
export function toOrbitTimes(item: google.GoogleEvent, tz: string): Pick<Event, "startAt" | "endAt" | "allDay"> | null {
  const s = item.start;
  const e = item.end;
  if (s?.dateTime) {
    const startAt = new Date(s.dateTime);
    let endAt = new Date(e?.dateTime ?? s.dateTime);
    if (endAt <= startAt) endAt = new Date(startAt.getTime() + 30 * 60_000);
    return { startAt, endAt, allDay: false };
  }
  if (s?.date) {
    const midnight = (d: string) => {
      const [y, m, day] = d.split("-").map(Number);
      return new Date(new TZDate(y, m - 1, day, 0, 0, tz).getTime());
    };
    const startAt = midnight(s.date);
    let endAt = e?.date ? midnight(e.date) : addDays(startAt, 1);
    if (endAt <= startAt) endAt = addDays(startAt, 1);
    return { startAt, endAt, allDay: true };
  }
  return null;
}

/** Applies one Google change. Returns true if Zing Planner's data changed. */
/** The line Zing Planner appends to the Google copy (a link back), so it can be told apart from the person's own text. */
const orbitFooter = (event: { task: { id: string } | null }) => (event.task ? `${APP_NAME} task: ${env.webOrigin}/tasks?task=${event.task.id}` : `Planned in ${APP_NAME}`);

/** Google descriptions may be HTML; keep readable plain text, without Zing Planner's own footer. */
export function descriptionFromGoogle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split("\n")
    // Ours, including the wording from before the rename (events synced earlier still carry it).
    .filter((line) => !/^\s*((Orbit|Zing Planner) task: \S+|Planned in (Orbit|Zing Planner))\s*$/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text.slice(0, 10_000) : null;
}

async function applyInbound(item: google.GoogleEvent, user: User): Promise<boolean> {
  const existing = await prisma.event.findUnique({ where: { ownerId_externalId: { ownerId: user.id, externalId: item.id } } });
  const declined = item.attendees?.some((a) => a.self && a.responseStatus === "declined");
  if (item.status === "cancelled" || declined || (item.eventType && SKIPPED_EVENT_TYPES.has(item.eventType))) {
    if (!existing) return false;
    await prisma.event.delete({ where: { id: existing.id } });
    await clearReminders("EVENT_START", existing.id);
    return true;
  }

  const times = toOrbitTimes(item, safeTz(user.timezone));
  if (!times) return false;
  const updated = item.updated ? new Date(item.updated) : new Date();
  const external = { externalUrl: item.htmlLink ?? null, externalUpdatedAt: updated, color: colorFromGoogle(item.colorId) };

  if (existing) {
    // Our own push echoing back, or nothing newer than what we already applied.
    if (existing.externalUpdatedAt && updated <= existing.externalUpdatedAt) return false;
    const event = await prisma.event.update({ where: { id: existing.id }, data: { title: item.summary?.trim() || existing.title, description: descriptionFromGoogle(item.description), ...times, ...external } });
    await syncEventReminder(event);
    return true;
  }

  // A Zing Planner block we pushed but whose Google id we haven't stored yet (sync raced the push).
  const orbitId = item.extendedProperties?.private?.orbitEventId;
  if (orbitId) {
    const own = await prisma.event.findFirst({ where: { id: orbitId, ownerId: user.id } });
    if (own) {
      await prisma.event.update({ where: { id: own.id }, data: { externalId: item.id, ...external } });
      return false;
    }
  }

  await prisma.event.create({
    data: { title: item.summary?.trim() || "(No title)", description: descriptionFromGoogle(item.description), ...times, ownerId: user.id, source: SOURCE, externalId: item.id, ...external },
  });
  return true;
}

// ---------- Push: Zing Planner → Google

function toGoogle(event: Event & { task: { id: string } | null }, tz: string, leadMin: number): Partial<google.GoogleEvent> & Record<string, unknown> {
  const date = (d: Date) => format(new TZDate(d.getTime(), tz), "yyyy-MM-dd");
  return {
    summary: event.title,
    start: event.allDay ? { date: date(event.startAt) } : { dateTime: event.startAt.toISOString(), timeZone: tz },
    end: event.allDay ? { date: date(event.endAt) } : { dateTime: event.endAt.toISOString(), timeZone: tz },
    // Their notes, then a link back to Zing Planner (stripped again when the event syncs back).
    description: [event.description?.trim(), orbitFooter(event)].filter(Boolean).join("\n\n"),
    extendedProperties: { private: { orbitEventId: event.id } },
    // null clears a color set earlier (back to the calendar's default)
    colorId: googleColorId(event.color) ?? null,
    // The Google Calendar app on your phone reminds you too, at the same lead time as Zing Planner.
    reminders: leadMin > 0 && !event.allDay ? { useDefault: false, overrides: [{ method: "popup", minutes: leadMin }] } : { useDefault: true },
  };
}

async function accountFor(userId: string) {
  return prisma.calendarAccount.findUnique({ where: { userId_provider: { userId, provider: PROVIDER } }, include: { user: true } });
}

/** Creates or updates the Google copy of a Zing Planner block. */
export async function pushEvent(eventId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { task: { select: { id: true } } } });
  if (!event || event.source !== "orbit") return; // imported meetings are edited in Google
  const account = await accountFor(event.ownerId);
  if (!account) return;
  const token = await accessToken(account);
  const body = toGoogle(event, safeTz(account.user.timezone), account.user.reminderLeadMin);

  let saved: google.GoogleEvent;
  if (event.externalId) {
    try {
      saved = await google.patchEvent(token, account.calendarId, event.externalId, body);
    } catch (err) {
      // Deleted on the Google side: put it back.
      if (!(err instanceof google.GoogleApiError) || ![404, 410].includes(err.status)) throw err;
      saved = await google.insertEvent(token, account.calendarId, body);
    }
  } else {
    saved = await google.insertEvent(token, account.calendarId, body);
  }
  await prisma.event.update({
    where: { id: event.id },
    data: { externalId: saved.id, externalUrl: saved.htmlLink ?? null, externalUpdatedAt: saved.updated ? new Date(saved.updated) : null },
  });
}

export async function pushDelete(ownerId: string, externalId: string) {
  const account = await accountFor(ownerId);
  if (!account) return;
  try {
    await google.deleteEvent(await accessToken(account), account.calendarId, externalId);
  } catch (err) {
    if (!(err instanceof google.GoogleApiError) || ![404, 410].includes(err.status)) throw err; // already gone is fine
  }
}

/** After connecting: put upcoming Zing Planner blocks into Google too. */
async function backfillPush(userId: string): Promise<number> {
  const pending = await prisma.event.findMany({
    where: { ownerId: userId, source: "orbit", externalId: null, endAt: { gt: addDays(new Date(), -1) } },
    orderBy: { startAt: "asc" },
    take: BACKFILL_LIMIT,
    select: { id: true },
  });
  for (const e of pending) await pushEvent(e.id);
  return pending.length;
}

// ---------- Push notifications from Google (needs a public HTTPS URL)

async function ensureWatch(account: CalendarAccount, token: string) {
  if (!env.googleWebhookBaseUrl) return;
  if (account.channelId && account.channelExpiresAt && account.channelExpiresAt.getTime() - Date.now() > 86_400_000) return;
  if (account.channelId && account.channelResourceId) await google.stopChannel(token, account.channelId, account.channelResourceId).catch(() => {});
  const channel = { id: randomUUID(), token: randomBytes(24).toString("base64url"), address: `${env.googleWebhookBaseUrl}/api/v1/integrations/google/webhook` };
  const res = await google.watchEvents(token, account.calendarId, channel);
  await prisma.calendarAccount.update({
    where: { id: account.id },
    data: { channelId: channel.id, channelToken: channel.token, channelResourceId: res.resourceId, channelExpiresAt: new Date(Number(res.expiration)) },
  });
}

/** Google says "something changed": verify the channel and queue a sync. */
export async function handleWebhook(headers: { channelId?: string; token?: string; state?: string }) {
  if (!headers.channelId || headers.state === "sync") return; // "sync" is Google's hello when a channel opens
  const account = await prisma.calendarAccount.findUnique({ where: { channelId: headers.channelId } });
  if (!account || !account.channelToken || account.channelToken !== headers.token) return;
  await queueGoogleJob({ type: "sync", accountId: account.id });
}
