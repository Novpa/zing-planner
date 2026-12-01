import { afterEach, beforeEach, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import * as Y from "yjs";
import { ServerBlockNoteEditor } from "@blocknote/server-util";
import { NOTE_FRAGMENT } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { encryptSecret } from "../src/lib/crypto";
import { DRIVE_SCOPE, setGoogleFetchForTests } from "../src/lib/google";
import { noteHtml } from "../src/lib/note-html";
import { syncAccount, syncNoteEverywhere } from "../src/services/drive-notes.service";
import { resetDb, signedIn } from "./helpers";

type DriveItem = { id: string; name: string; mimeType: string; parents: string[]; trashed: boolean; html?: string };

/** Just enough of Google Drive (and the token endpoint) for the notes copy. */
class FakeDrive {
  files = new Map<string, DriveItem>();
  uploads = 0;
  grantDrive = true;
  private seq = 0;

  private json(status: number, body?: unknown) {
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }
  private multipart(body: string) {
    const parts = body.split(/--orbit[a-z0-9]+/).filter((p) => p.includes("Content-Type"));
    const content = (p: string) => p.slice(p.indexOf("\r\n\r\n") + 4).replace(/\r\n$/, "");
    return { meta: JSON.parse(content(parts[0])), html: content(parts[1]) };
  }
  private move(file: DriveItem, q: URLSearchParams) {
    const add = q.get("addParents");
    const remove = q.get("removeParents");
    if (remove) file.parents = file.parents.filter((p) => p !== remove);
    if (add) file.parents.push(add);
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (url.host === "oauth2.googleapis.com") {
      const idToken = `x.${Buffer.from(JSON.stringify({ email: "me@gmail.com" })).toString("base64url")}.y`;
      const scope = `openid email https://www.googleapis.com/auth/calendar.events${this.grantDrive ? ` ${DRIVE_SCOPE}` : ""}`;
      return this.json(200, { access_token: "a", refresh_token: "r", expires_in: 3600, id_token: idToken, scope });
    }
    if (url.pathname.startsWith("/calendar/")) return this.json(200, { items: [], nextSyncToken: "1" });

    const m = url.pathname.match(/^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/);
    if (!m) return this.json(404, {});
    const [, upload, id] = m;
    if (method === "POST") {
      const { meta, html } = upload ? this.multipart(String(init?.body)) : { meta: JSON.parse(String(init?.body)), html: undefined };
      const file: DriveItem = { id: `f${++this.seq}`, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? ["root"], trashed: false, html };
      if (upload) this.uploads++;
      this.files.set(file.id, file);
      return this.json(200, { id: file.id, webViewLink: `https://drive/${file.id}` });
    }
    const file = id ? this.files.get(decodeURIComponent(id)) : undefined;
    if (!file) return this.json(404, { error: { status: "NOT_FOUND" } });
    if (method === "GET") return this.json(200, { id: file.id, name: file.name, trashed: file.trashed });
    if (method === "PATCH") {
      if (upload) {
        const { meta, html } = this.multipart(String(init?.body));
        Object.assign(file, { name: meta.name, html });
        this.uploads++;
      } else Object.assign(file, JSON.parse(String(init?.body)));
      this.move(file, url.searchParams);
      return this.json(200, { id: file.id });
    }
    return this.json(405, {});
  };

  live = () => [...this.files.values()].filter((f) => !f.trashed);
  byName = (name: string) => this.live().find((f) => f.name === name);
}

let drive: FakeDrive;
beforeEach(async () => {
  await resetDb();
  drive = new FakeDrive();
  setGoogleFetchForTests(drive.fetch);
});
afterEach(() => setGoogleFetchForTests(undefined));

/** A note's document the way BlockNote stores it. */
function ydoc(blocks: unknown[]) {
  const doc = ServerBlockNoteEditor.create().blocksToYDoc(blocks as never, NOTE_FRAGMENT);
  return Buffer.from(Y.encodeStateAsUpdate(doc));
}

async function withDrive(email: string, role: "MEMBER" | "ADMIN" = "MEMBER") {
  const s = await signedIn(email, role);
  const account = await prisma.calendarAccount.create({
    data: {
      userId: s.user.id,
      provider: "google",
      email: "me@gmail.com",
      accessTokenEnc: encryptSecret("a"),
      refreshTokenEnc: encryptSecret("r"),
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
      scopes: `openid email ${DRIVE_SCOPE}`,
      driveNotes: true,
    },
  });
  return { ...s, account };
}

describe("note → HTML", () => {
  it("renders real BlockNote documents: headings, styles, links, nested lists, checks, tables, code, quotes", () => {
    const html = noteHtml(
      {
        title: "Plan",
        emoji: "🚀",
        ydoc: ydoc([
          { type: "heading", props: { level: 2 }, content: "Goals" },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Ship <fast>", styles: { bold: true } },
              { type: "link", href: "https://x.io", content: "spec" },
            ],
          },
          { type: "bulletListItem", content: "Design", children: [{ type: "bulletListItem", content: "Icons" }] },
          { type: "bulletListItem", content: "Build" },
          { type: "numberedListItem", content: "First" },
          { type: "checkListItem", props: { checked: true }, content: "Booked" },
          { type: "quote", content: "Less is more" },
          { type: "codeBlock", content: "npm start" },
          { type: "table", content: { type: "tableContent", rows: [{ cells: ["Who", "What"] }, { cells: ["Alex", "Slides"] }] } },
          { type: "image", props: { url: "/api/v1/notes/x/images/abc.png", caption: "Mock" } },
        ]),
      },
      { origin: "https://orbit.test" },
    );
    expect(html).toContain("<h1>🚀 Plan</h1>");
    expect(html).toContain("<h2>Goals</h2>");
    expect(html).toContain("<b>Ship &lt;fast&gt;</b>"); // escaped
    expect(html).toContain('<a href="https://x.io">spec</a>');
    expect(html).toContain("<ul><li>Design<ul><li>Icons</li></ul></li><li>Build</li></ul>"); // one list, nested
    expect(html).toContain("<ol><li>First</li></ol>");
    expect(html).toContain("☑ Booked");
    expect(html).toContain("<i>Less is more</i>");
    expect(html).toContain(">npm start</pre>");
    expect(html).toMatch(/<th[^>]*>Who<\/th>.*<td[^>]*>Slides<\/td>/);
    expect(html).toContain('<a href="https://orbit.test/api/v1/notes/x/images/abc.png">Mock</a>'); // not embeddable → linked
  });
});

describe("notes copy in Google Drive", () => {
  it("asks for Drive access only when turned on, then switches on from Google's callback", async () => {
    const s = await signedIn("u@x.io");
    await prisma.calendarAccount.create({
      data: {
        userId: s.user.id,
        provider: "google",
        email: "me@gmail.com",
        accessTokenEnc: encryptSecret("a"),
        refreshTokenEnc: encryptSecret("r"),
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        scopes: "openid email",
      },
    });
    const { url } = (await s.agent.post("/api/v1/integrations/google/drive").send({ enabled: true }).expect(200)).body;
    expect(decodeURIComponent(url)).toContain(DRIVE_SCOPE);

    // They untick the Drive permission on Google's screen: not turned on.
    drive.grantDrive = false;
    const st = (drive: boolean) => jwt.sign({ purpose: "google-connect", drive }, env.jwtAccessSecret, { subject: s.user.id, expiresIn: "10m" });
    const refused = await s.agent.get(`/api/v1/integrations/google/callback?code=c&state=${st(true)}`).expect(302);
    expect(refused.headers.location).toContain("google=error");
    drive.grantDrive = true;
    const ok = await s.agent.get(`/api/v1/integrations/google/callback?code=c&state=${st(true)}`).expect(302);
    expect(ok.headers.location).toBe(`${env.webOrigin}/settings?google=drive`);
    const status = (await s.agent.get("/api/v1/integrations").expect(200)).body.google.drive;
    expect(status).toMatchObject({ granted: true, enabled: true });
    expect(drive.byName("Zing Planner notes")).toBeTruthy(); // first copy started
  });

  it("copies the notes each person can see into their Drive, mirroring spaces and folders", async () => {
    const alice = await withDrive("alice@x.io");
    const bob = await withDrive("bob@x.io", "ADMIN");
    const team = await prisma.space.create({ data: { name: "Team", emoji: "🏢" } });
    const handbook = await prisma.folder.create({ data: { name: "Handbook", emoji: "📚", spaceId: team.id } });
    const secret = await prisma.space.create({ data: { name: "Secret", isPrivate: true, members: { create: [{ userId: alice.user.id }] } } });
    const onboarding = await prisma.note.create({
      data: { title: "Onboarding", spaceId: team.id, folderId: handbook.id, ydoc: ydoc([{ type: "paragraph", content: "Welcome aboard" }]) },
    });
    await prisma.note.create({ data: { title: "Day one", spaceId: team.id, parentId: onboarding.id } });
    await prisma.note.create({ data: { title: "Salaries", spaceId: secret.id } });

    await syncAccount(alice.account.id);
    await syncAccount(bob.account.id);

    const aliceRoot = (await prisma.calendarAccount.findUniqueOrThrow({ where: { id: alice.account.id } })).driveRootId!;
    const doc = drive
      .live()
      .find(
        (f) =>
          f.name === "Onboarding" &&
          f.parents.includes(
            drive.live().find((x) => x.name === "📚 Handbook" && x.parents.includes(drive.live().find((y) => y.name === "🏢 Team" && y.parents.includes(aliceRoot))!.id))!.id,
          ),
      );
    expect(doc?.mimeType).toBe("application/vnd.google-apps.document");
    expect(doc?.html).toContain("Welcome aboard");
    expect(doc?.html).toContain(`${env.webOrigin}/notes/${onboarding.id}`); // "Open in Zing Planner"
    expect(drive.byName("Onboarding › Day one")).toBeTruthy(); // sub-pages named with their path
    // Private means private: only Alice gets the secret note, not even the admin.
    expect(drive.live().filter((f) => f.name === "Salaries")).toHaveLength(1);
    expect(drive.live().filter((f) => f.name === "Onboarding")).toHaveLength(2);
    expect((await prisma.calendarAccount.findUniqueOrThrow({ where: { id: alice.account.id } })).driveSyncedAt).not.toBeNull();

    // Nothing changed → nothing re-uploaded.
    const before = drive.uploads;
    await syncAccount(alice.account.id);
    expect(drive.uploads).toBe(before);
  });

  it("updates on edits, trashes deleted notes and ones they lost access to, and survives a deleted folder", async () => {
    const alice = await withDrive("alice@x.io");
    const space = await prisma.space.create({ data: { name: "Ops" } });
    const note = await prisma.note.create({ data: { title: "Runbook", spaceId: space.id } });
    await syncAccount(alice.account.id);
    const fileId = drive.byName("Runbook")!.id;
    expect(drive.byName("🚀 Ops")).toBeTruthy();

    await prisma.note.update({ where: { id: note.id }, data: { title: "Runbook v2", ydoc: ydoc([{ type: "paragraph", content: "Restart the API" }]) } });
    await syncNoteEverywhere(note.id);
    expect(drive.files.get(fileId)).toMatchObject({ name: "Runbook v2", trashed: false }); // same Doc, updated
    expect(drive.files.get(fileId)?.html).toContain("Restart the API");

    await prisma.note.update({ where: { id: note.id }, data: { archivedAt: new Date() } });
    await syncNoteEverywhere(note.id);
    expect(drive.files.get(fileId)?.trashed).toBe(true);

    // Restored, then the space turns private without Alice: her copy goes away on the next full pass.
    await prisma.note.update({ where: { id: note.id }, data: { archivedAt: null } });
    await syncNoteEverywhere(note.id);
    expect(drive.byName("Runbook v2")).toBeTruthy();
    await prisma.space.update({ where: { id: space.id }, data: { isPrivate: true } });
    await syncAccount(alice.account.id);
    expect(drive.byName("Runbook v2")).toBeUndefined();
    expect(drive.byName("🚀 Ops")).toBeUndefined(); // its now-empty folder too

    // They deleted the whole "Zing Planner notes" folder in Drive: it's rebuilt.
    await prisma.space.update({ where: { id: space.id }, data: { isPrivate: false } });
    await syncAccount(alice.account.id);
    const root = (await prisma.calendarAccount.findUniqueOrThrow({ where: { id: alice.account.id } })).driveRootId!;
    drive.files.get(root)!.trashed = true;
    await syncAccount(alice.account.id);
    expect(drive.live().filter((f) => f.name === "Zing Planner notes")).toHaveLength(1);
    expect(drive.byName("Runbook v2")).toBeTruthy();

    // A folder made before the app was renamed keeps its contents and gets the new name.
    const current = (await prisma.calendarAccount.findUniqueOrThrow({ where: { id: alice.account.id } })).driveRootId!;
    drive.files.get(current)!.name = "Orbit notes";
    await syncAccount(alice.account.id);
    expect(drive.byName("Zing Planner notes")?.id).toBe(current);
    expect(drive.byName("Orbit notes")).toBeUndefined();
  });
});
