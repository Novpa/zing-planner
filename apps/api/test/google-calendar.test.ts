import { afterEach, beforeEach, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { decryptSecret, encryptSecret } from "../src/lib/crypto";
import { setGoogleFetchForTests, type GoogleEvent } from "../src/lib/google";
import { resetGoogleSyncState, runSync } from "../src/services/google-calendar.service";
import { app, resetDb, signedIn } from "./helpers";
import request from "supertest";

/** An in-memory Google Calendar that speaks just enough of the real API. */
class FakeGoogle {
  events = new Map<string, GoogleEvent>();
  calls: { method: string; path: string; body?: unknown }[] = [];
  syncVersion = 0;
  expireSyncTokens = false;
  refreshFails = false;
  private seq = 0;
  private changedSince = new Map<number, Set<string>>();

  add(e: Partial<GoogleEvent> & { id: string }) {
    this.events.set(e.id, { status: "confirmed", updated: new Date().toISOString(), htmlLink: `https://calendar.google.com/e/${e.id}`, ...e });
    this.touch(e.id);
  }
  /** Mark an event as changed so the next incremental sync returns it. */
  touch(id: string) {
    for (const set of this.changedSince.values()) set.add(id);
  }
  private json(status: number, body?: unknown) {
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init?.body;
    this.calls.push({ method, path: url.pathname, body });

    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("grant_type") === "refresh_token") {
        if (this.refreshFails) return this.json(400, { error: "invalid_grant" });
        return this.json(200, { access_token: "access-refreshed", expires_in: 3600 });
      }
      const idToken = `x.${Buffer.from(JSON.stringify({ email: "person@gmail.com" })).toString("base64url")}.y`;
      return this.json(200, { access_token: "access-1", refresh_token: "refresh-secret-1", expires_in: 3600, id_token: idToken, scope: "openid email https://www.googleapis.com/auth/calendar.events" });
    }
    if (url.pathname === "/revoke") return this.json(200, {});

    const m = url.pathname.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/);
    if (!m) return this.json(404, { error: { status: "NOT_FOUND" } });
    const id = m[1] && decodeURIComponent(m[1]);

    if (method === "GET") {
      const token = url.searchParams.get("syncToken");
      let items: GoogleEvent[];
      if (token) {
        if (this.expireSyncTokens) return this.json(410, { error: { status: "GONE" } });
        items = [...(this.changedSince.get(Number(token)) ?? [])].map((i) => this.events.get(i)!).filter(Boolean);
      } else {
        items = [...this.events.values()].filter((e) => e.status !== "cancelled");
      }
      const next = ++this.syncVersion;
      this.changedSince.set(next, new Set());
      return this.json(200, { items, nextSyncToken: String(next) });
    }
    if (method === "POST") {
      const created = { ...(body as GoogleEvent), id: `g${++this.seq}`, status: "confirmed" as const, updated: new Date().toISOString(), htmlLink: `https://calendar.google.com/e/g${this.seq}` };
      this.events.set(created.id, created);
      return this.json(200, created);
    }
    const existing = id ? this.events.get(id) : undefined;
    if (!existing || existing.status === "cancelled") return this.json(404, { error: { status: "NOT_FOUND" } });
    if (method === "PATCH") {
      const updated = { ...existing, ...(body as GoogleEvent), updated: new Date(Date.now() + 1).toISOString() };
      this.events.set(id!, updated);
      return this.json(200, updated);
    }
    if (method === "DELETE") {
      this.events.set(id!, { ...existing, status: "cancelled" });
      return new Response(null, { status: 204 });
    }
    return this.json(405, {});
  };
}

let google: FakeGoogle;
beforeEach(async () => {
  await resetDb();
  resetGoogleSyncState();
  google = new FakeGoogle();
  setGoogleFetchForTests(google.fetch);
});
afterEach(() => setGoogleFetchForTests(undefined));

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const state = (userId: string, opts: jwt.SignOptions = {}) => jwt.sign({ purpose: "google-connect" }, env.jwtAccessSecret, { subject: userId, expiresIn: "10m", ...opts });

async function connected(email = "u@x.io") {
  const s = await signedIn(email);
  await prisma.user.update({ where: { id: s.user.id }, data: { timezone: "Asia/Jakarta" } });
  const res = await s.agent.get(`/api/v1/integrations/google/callback?code=abc&state=${state(s.user.id)}`).expect(302);
  expect(res.headers.location).toBe(`${env.webOrigin}/settings?google=connected`);
  const account = await prisma.calendarAccount.findFirstOrThrow({ where: { userId: s.user.id } });
  return { ...s, account };
}

describe("connecting", () => {
  it("builds Google's consent URL for offline calendar access", async () => {
    const { agent } = await signedIn("u@x.io");
    const { url } = (await agent.get("/api/v1/integrations/google/connect").expect(200)).body;
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("client_id")).toBe("test-client-id");
    expect(u.searchParams.get("redirect_uri")).toBe(`${env.webOrigin}/api/v1/integrations/google/callback`);
    expect(u.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/calendar.events");
    expect(u.searchParams.get("access_type")).toBe("offline");
    // The Google account is chosen freshly every time (it's usually a Gmail, not the Zing Planner login email).
    expect(u.searchParams.get("login_hint")).toBeNull();
    expect(u.searchParams.get("prompt")).toBe("select_account consent");
  });

  it("is hidden when the server has no Google credentials", async () => {
    const { agent } = await signedIn("u@x.io");
    const saved = env.googleClientId;
    env.googleClientId = undefined;
    try {
      expect((await agent.get("/api/v1/integrations").expect(200)).body.google).toMatchObject({ configured: false, connected: false });
      await agent.get("/api/v1/integrations/google/connect").expect(503);
    } finally {
      env.googleClientId = saved;
    }
  });

  it("stores encrypted tokens, imports meetings, and pushes existing Zing Planner blocks", async () => {
    const s = await signedIn("u@x.io");
    const block = (await s.agent.post("/api/v1/events").send({ title: "Deep work", startAt: inHours(24), endAt: inHours(26) })).body.event;
    google.add({ id: "meet1", summary: "Client call", start: { dateTime: inHours(3) }, end: { dateTime: inHours(4) } });
    google.add({ id: "declined", summary: "Optional sync", start: { dateTime: inHours(5) }, end: { dateTime: inHours(6) }, attendees: [{ self: true, responseStatus: "declined" }] });
    google.add({ id: "wl", summary: "Office", eventType: "workingLocation", start: { date: "2030-01-02" }, end: { date: "2030-01-03" } });
    google.add({ id: "holiday", summary: "Holiday", start: { date: "2030-01-02" }, end: { date: "2030-01-03" } });
    await prisma.user.update({ where: { id: s.user.id }, data: { timezone: "Asia/Jakarta" } });

    await s.agent.get(`/api/v1/integrations/google/callback?code=abc&state=${state(s.user.id)}`).expect(302);

    const account = await prisma.calendarAccount.findFirstOrThrow({ where: { userId: s.user.id } });
    expect(account.email).toBe("person@gmail.com");
    expect(account.refreshTokenEnc).not.toContain("refresh-secret-1"); // encrypted at rest
    expect(decryptSecret(account.refreshTokenEnc)).toBe("refresh-secret-1");
    expect(account.syncToken).not.toBeNull();

    const imported = await prisma.event.findMany({ where: { ownerId: s.user.id, source: "google" }, orderBy: { title: "asc" } });
    expect(imported.map((e) => e.title)).toEqual(["Client call", "Holiday"]);
    const holiday = imported.find((e) => e.allDay)!;
    expect(holiday.startAt.toISOString()).toBe("2030-01-01T17:00:00.000Z"); // midnight in Jakarta
    expect(await prisma.reminder.count({ where: { targetId: { in: imported.map((e) => e.id) } } })).toBe(0); // Google reminds about its own

    const pushed = google.calls.find((c) => c.method === "POST" && c.path.endsWith("/events"));
    expect(pushed?.body).toMatchObject({
      summary: "Deep work",
      extendedProperties: { private: { orbitEventId: block.id } },
      // The Google Calendar app reminds them too, at their Zing Planner lead time (default 15 min).
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] },
    });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).externalId).toMatch(/^g\d+$/);

    const status = (await s.agent.get("/api/v1/integrations").expect(200)).body.google;
    expect(status).toMatchObject({ configured: true, connected: true, email: "person@gmail.com", status: "active" });
  });

  it("rejects forged, expired or mismatched sign-in callbacks", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const { user: other } = await signedIn("other@x.io");
    const loc = async (qs: string) => (await agent.get(`/api/v1/integrations/google/callback?${qs}`).expect(302)).headers.location as string;

    expect(await loc(`code=abc&state=${jwt.sign({ purpose: "google-connect" }, "wrong-secret", { subject: user.id })}`)).toContain("google=error");
    expect(await loc(`code=abc&state=${state(user.id, { expiresIn: -10 })}`)).toContain("expired");
    expect(await loc(`code=abc&state=${state(other.id)}`)).toContain("different");
    expect(await loc("error=access_denied")).toContain("cancelled");
    expect(await prisma.calendarAccount.count()).toBe(0);
  });
});

describe("two-way sync", () => {
  it("pushes Zing Planner changes to Google and keeps imported meetings read-only", async () => {
    const { agent } = await connected();
    const block = (await agent.post("/api/v1/events").send({ title: "Focus", startAt: inHours(30), endAt: inHours(31) }).expect(201)).body.event;
    const { externalId } = await prisma.event.findUniqueOrThrow({ where: { id: block.id } });
    expect(google.events.get(externalId!)).toMatchObject({ summary: "Focus" });

    const [newStart, newEnd] = [inHours(32), inHours(33)];
    await agent.patch(`/api/v1/events/${block.id}`).send({ title: "Focus (moved)", startAt: newStart, endAt: newEnd }).expect(200);
    expect(google.events.get(externalId!)).toMatchObject({ summary: "Focus (moved)", start: { dateTime: newStart } });

    await agent.delete(`/api/v1/events/${block.id}`).expect(204);
    expect(google.events.get(externalId!)?.status).toBe("cancelled");

    google.add({ id: "standup", summary: "Standup", start: { dateTime: inHours(2) }, end: { dateTime: inHours(3) } });
    const account = await prisma.calendarAccount.findFirstOrThrow();
    await runSync(account.id);
    const meeting = await prisma.event.findFirstOrThrow({ where: { externalId: "standup" } });
    await agent.patch(`/api/v1/events/${meeting.id}`).send({ title: "mine now" }).expect(409);
    await agent.delete(`/api/v1/events/${meeting.id}`).expect(409);
  });

  it("applies Google-side edits and deletions, ignoring its own echoes", async () => {
    const { agent, account, user } = await connected();
    google.add({ id: "m1", summary: "Review", start: { dateTime: inHours(5) }, end: { dateTime: inHours(6) } });
    const block = (await agent.post("/api/v1/events").send({ title: "Write spec", startAt: inHours(8), endAt: inHours(9) })).body.event;
    await runSync(account.id);

    // Someone renames the meeting and the user drags the Zing Planner block in Google.
    const m1 = google.events.get("m1")!;
    google.events.set("m1", { ...m1, summary: "Design review", updated: new Date(Date.now() + 5000).toISOString() });
    google.touch("m1");
    const gid = (await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).externalId!;
    const g = google.events.get(gid)!;
    const movedTo = inHours(10);
    google.events.set(gid, { ...g, start: { dateTime: movedTo }, end: { dateTime: inHours(11) }, updated: new Date(Date.now() + 5000).toISOString() });
    google.touch(gid);
    await runSync(account.id);

    expect((await prisma.event.findFirstOrThrow({ where: { externalId: "m1" } })).title).toBe("Design review");
    const moved = await prisma.event.findUniqueOrThrow({ where: { id: block.id } });
    expect(moved.startAt.toISOString()).toBe(movedTo);
    expect(moved.source).toBe("orbit"); // still a Zing Planner block, still editable

    // Cancelled in Google → gone from Zing Planner.
    google.events.set("m1", { ...google.events.get("m1")!, status: "cancelled" });
    google.touch("m1");
    await runSync(account.id);
    expect(await prisma.event.count({ where: { externalId: "m1" } })).toBe(0);
    expect(user).toBeTruthy();
  });

  it("syncs descriptions both ways, keeping Zing Planner's link line out of the text", async () => {
    const { agent, account } = await connected();
    const block = (await agent.post("/api/v1/events").send({ title: "Plan", description: "Agenda:\n- budget", startAt: inHours(8), endAt: inHours(9) }).expect(201)).body.event;
    const gid = (await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).externalId!;
    expect(google.events.get(gid)?.description).toBe("Agenda:\n- budget\n\nPlanned in Zing Planner");

    // Edited in Google (HTML, as Google's web app writes it): Zing Planner gets the plain text back, minus its footer
    // (here the wording from before the rename, as on events synced back then).
    google.events.set(gid, { ...google.events.get(gid)!, description: "Agenda:<br>- budget<br>- hiring &amp; roles<br><br>Planned in Orbit", updated: new Date(Date.now() + 5000).toISOString() });
    google.touch(gid);
    google.add({ id: "m2", summary: "Sync", description: "Dial-in: <b>123</b>", start: { dateTime: inHours(3) }, end: { dateTime: inHours(4) } });
    await runSync(account.id);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).description).toBe("Agenda:\n- budget\n- hiring & roles");
    expect((await prisma.event.findFirstOrThrow({ where: { externalId: "m2" } })).description).toBe("Dial-in: 123");
  });

  it("keeps block colors in step with Google's event colors", async () => {
    const { agent, account } = await connected();
    const block = (await agent.post("/api/v1/events").send({ title: "Gym", startAt: inHours(40), endAt: inHours(41), color: "#33b679" }).expect(201)).body.event;
    expect(block.color).toBe("#33b679");
    const gid = (await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).externalId!;
    expect(google.events.get(gid)?.colorId).toBe("2"); // Sage

    await agent.post("/api/v1/events").send({ title: "Bad", startAt: inHours(40), endAt: inHours(41), color: "#123456" }).expect(400); // only Google's palette
    await agent.patch(`/api/v1/events/${block.id}`).send({ color: null }).expect(200);
    expect(google.events.get(gid)?.colorId).toBeNull(); // back to the calendar's default

    // Recolored in Google → comes back to Zing Planner.
    google.events.set(gid, { ...google.events.get(gid)!, colorId: "11", updated: new Date(Date.now() + 5000).toISOString() });
    google.touch(gid);
    await runSync(account.id);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).color).toBe("#d50000"); // Tomato
  });

  it("syncs when a calendar view opens, but not more than every 20 seconds", async () => {
    const { agent } = await connected();
    const lists = () => google.calls.filter((c) => c.method === "GET").length;
    const before = lists();
    await agent.post("/api/v1/integrations/google/sync?ifStale=1").expect(200);
    expect(lists()).toBe(before); // just synced while connecting

    await prisma.calendarAccount.updateMany({ data: { lastSyncedAt: new Date(Date.now() - 60_000) } });
    await agent.post("/api/v1/integrations/google/sync?ifStale=1").expect(200);
    expect(lists()).toBe(before + 1);
    await agent.post("/api/v1/integrations/google/sync").expect(200); // the explicit "Sync now" always runs
    expect(lists()).toBe(before + 2);
  });

  it("does a full resync when Google expires the sync token", async () => {
    const { account } = await connected();
    google.add({ id: "a", summary: "A", start: { dateTime: inHours(1) }, end: { dateTime: inHours(2) } });
    google.expireSyncTokens = true;
    await runSync((await prisma.calendarAccount.findUniqueOrThrow({ where: { id: account.id } })).id).catch(() => {});
    google.expireSyncTokens = false;
    // The 410 led to a full list (no syncToken), which imported the event.
    expect(google.calls.some((c) => c.method === "GET" && !c.path.includes("syncToken"))).toBe(true);
    expect(await prisma.event.count({ where: { externalId: "a" } })).toBe(1);
  });

  it("refreshes expired access tokens and flags revoked access", async () => {
    const { account } = await connected();
    await prisma.calendarAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
    await runSync(account.id);
    const refreshed = await prisma.calendarAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(decryptSecret(refreshed.accessTokenEnc)).toBe("access-refreshed");

    await prisma.calendarAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
    google.refreshFails = true;
    await expect(runSync(account.id)).rejects.toThrow();
    expect(await prisma.calendarAccount.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
      status: "error",
      lastError: expect.stringContaining("Reconnect"),
    });
  });

  it("disconnects cleanly: revokes access, removes imported copies, keeps Zing Planner blocks", async () => {
    const { agent, user } = await connected();
    google.add({ id: "m", summary: "Meeting", start: { dateTime: inHours(1) }, end: { dateTime: inHours(2) } });
    const block = (await agent.post("/api/v1/events").send({ title: "Mine", startAt: inHours(3), endAt: inHours(4) })).body.event;
    await runSync((await prisma.calendarAccount.findFirstOrThrow()).id);

    await agent.delete("/api/v1/integrations/google").expect(204);
    expect(google.calls.some((c) => c.path === "/revoke")).toBe(true);
    expect(await prisma.calendarAccount.count()).toBe(0);
    expect(await prisma.event.count({ where: { ownerId: user.id, source: "google" } })).toBe(0);
    expect(await prisma.event.findUniqueOrThrow({ where: { id: block.id } })).toMatchObject({ title: "Mine", externalId: null });
  });

  it("only accepts push notifications with the right channel token", async () => {
    const { account } = await connected();
    await prisma.calendarAccount.update({ where: { id: account.id }, data: { channelId: "ch1", channelToken: "secret-token" } });
    google.add({ id: "pushed", summary: "Pushed", start: { dateTime: inHours(1) }, end: { dateTime: inHours(2) } });
    const hook = (token: string) =>
      request(app).post("/api/v1/integrations/google/webhook").set({ "x-goog-channel-id": "ch1", "x-goog-channel-token": token, "x-goog-resource-state": "exists" }).expect(200);

    await hook("forged");
    expect(await prisma.event.count({ where: { externalId: "pushed" } })).toBe(0);
    await hook("secret-token");
    expect(await prisma.event.count({ where: { externalId: "pushed" } })).toBe(1);
  });
});

describe("token encryption", () => {
  it("round-trips and detects tampering", () => {
    const packed = encryptSecret("ya29.secret");
    expect(packed).not.toContain("ya29");
    expect(decryptSecret(packed)).toBe("ya29.secret");
    const parts = packed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
});
