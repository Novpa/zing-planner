import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { NOTE_FRAGMENT } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { testEmits } from "../src/lib/realtime";
import { isNoteOpen, joinNote, leaveNote, receiveSync, type Peer } from "../src/lib/notes-collab";
import { versionAfterEdit } from "../src/lib/note-versions";
import { asSystem } from "../src/lib/tenant";
import { createCompany, resetDb, signedIn } from "./helpers";

beforeEach(resetDb);

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];
const tree = async (agent: Agent) => (await agent.get("/api/v1/spaces").expect(200)).body.spaces;
const newSpace = async (agent: Agent, body: object = { name: "Docs" }) => (await agent.post("/api/v1/spaces").send(body).expect(201)).body.id as string;
const newNote = async (agent: Agent, body: object) => (await agent.post("/api/v1/notes").send(body).expect(201)).body.note;

describe("notes", () => {
  it("live in spaces and folders, nest sub-pages up to 3 levels, and show in the sidebar tree", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const spaceId = await newSpace(agent);
    const { folder } = (await agent.post("/api/v1/folders").send({ spaceId, name: "Handbook" }).expect(201)).body;

    const top = await newNote(agent, {
      spaceId,
      title: "Meeting notes",
      emoji: "📝",
    });
    const inFolder = await newNote(agent, {
      folderId: folder.id,
      title: "Onboarding",
    });
    const child = await newNote(agent, {
      parentId: inFolder.id,
      title: "Day one",
    });
    const grandchild = await newNote(agent, { parentId: child.id });
    expect(top).toMatchObject({
      spaceId,
      folderId: null,
      parentId: null,
      emoji: "📝",
      createdBy: { id: user.id },
    });
    expect(inFolder).toMatchObject({ spaceId, folderId: folder.id });
    expect(child).toMatchObject({
      spaceId,
      folderId: null,
      parentId: inFolder.id,
    });
    expect(grandchild.title).toBe("");
    await agent.post("/api/v1/notes").send({ parentId: grandchild.id }).expect(400); // 4th level

    const [space] = await tree(agent);
    expect(space.notes.map((n: { id: string }) => n.id).sort()).toEqual([top.id, inFolder.id, child.id, grandchild.id].sort());
    expect(testEmits.some((e) => e.event === "notes:changed")).toBe(true);

    // Rename, then move a note with sub-pages under another note: too deep → refused; to another space: sub-pages follow.
    expect((await agent.patch(`/api/v1/notes/${top.id}`).send({ title: "Weekly sync" }).expect(200)).body.note.title).toBe("Weekly sync");
    await agent.patch(`/api/v1/notes/${inFolder.id}`).send({ parentId: top.id }).expect(400);
    await agent.patch(`/api/v1/notes/${child.id}`).send({ parentId: grandchild.id }).expect(400); // inside itself
    const other = await newSpace(agent, { name: "Other" });
    const moved = (await agent.patch(`/api/v1/notes/${inFolder.id}`).send({ spaceId: other }).expect(200)).body.note;
    expect(moved).toMatchObject({
      spaceId: other,
      folderId: null,
      parentId: null,
    });
    expect(await prisma.note.count({ where: { spaceId: other } })).toBe(3);

    // Deleting a folder keeps its notes (they move up into the space); a space with live notes can't be deleted.
    const again = await newNote(agent, {
      folderId: folder.id,
      title: "Policies",
    });
    await agent.delete(`/api/v1/folders/${folder.id}`).expect(204);
    expect((await prisma.note.findUniqueOrThrow({ where: { id: again.id } })).folderId).toBeNull();
    const admin = await signedIn("admin@x.io", "ADMIN");
    await admin.agent.delete(`/api/v1/spaces/${other}`).expect(409);
  });

  it("are hidden with their private space, and only the creator or an admin/manager can archive", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const carol = await signedIn("carol@x.io", "MANAGER");
    const secret = await newSpace(alice.agent, {
      name: "Leadership",
      isPrivate: true,
      memberIds: [bob.user.id],
    });
    const note = await newNote(alice.agent, {
      spaceId: secret,
      title: "Plans",
    });
    const sub = await newNote(alice.agent, {
      parentId: note.id,
      title: "Hiring",
    });

    await carol.agent.get(`/api/v1/notes/${note.id}`).expect(404);
    await carol.agent.post("/api/v1/notes").send({ parentId: note.id }).expect(404);
    expect((await carol.agent.get("/api/v1/notes?q=plans").expect(200)).body.notes).toEqual([]);
    expect((await bob.agent.get("/api/v1/notes?q=plans").expect(200)).body.notes).toHaveLength(1);

    // Bob can see and edit, but not archive someone else's note.
    await bob.agent.patch(`/api/v1/notes/${note.id}`).send({ emoji: "🗺️" }).expect(200);
    await bob.agent.post(`/api/v1/notes/${note.id}/archive`).expect(403);
    await alice.agent.post(`/api/v1/notes/${note.id}/archive`).expect(204);
    expect((await tree(alice.agent))[0].notes).toEqual([]); // sub-page archived with it
    expect((await alice.agent.get("/api/v1/notes?archived=true").expect(200)).body.notes).toHaveLength(2);
    // A space's Trash only lists that space; tree entries say who created them (for the delete button).
    expect((await alice.agent.get(`/api/v1/notes?archived=true&spaceId=${secret}`).expect(200)).body.notes).toHaveLength(2);
    expect((await alice.agent.get(`/api/v1/notes?archived=true&spaceId=${await newSpace(alice.agent, { name: "Empty" })}`).expect(200)).body.notes).toHaveLength(0);
    await alice.agent.post(`/api/v1/notes/${note.id}/restore`).expect(200);
    const restored = (await tree(alice.agent)).find((sp: { id: string }) => sp.id === secret).notes;
    expect(restored.map((n: { id: string }) => n.id).sort()).toEqual([note.id, sub.id].sort());
    expect(restored[0].createdById).toBe(alice.user.id);

    // Admins outside the private space can't see or delete its notes; members can't delete for good.
    await alice.agent.delete(`/api/v1/notes/${note.id}`).expect(403);
    const admin = await signedIn("admin@x.io", "ADMIN");
    await admin.agent.get(`/api/v1/notes/${note.id}`).expect(404);
    await admin.agent.delete(`/api/v1/notes/${note.id}`).expect(404);

    // Managers can archive anyone's note in a space they can see.
    const open = await newNote(alice.agent, {
      spaceId: await newSpace(alice.agent, { name: "Public" }),
    });
    await carol.agent.post(`/api/v1/notes/${open.id}/archive`).expect(204);
    // …and admins can delete a note for good (in a space they can see).
    await admin.agent.delete(`/api/v1/notes/${open.id}`).expect(204);
    expect(await prisma.note.count({ where: { id: open.id } })).toBe(0);
  });
});

/** A minimal Yjs client talking to the collab server through a fake peer. */
function client(id: string, userId: string, noteId: string) {
  const doc = new Y.Doc();
  const peer: Peer = {
    id,
    userId,
    sendSync: (message) => {
      const encoder = encoding.createEncoder();
      syncProtocol.readSyncMessage(decoding.createDecoder(message), encoder, doc, "server");
      if (encoding.length(encoder) > 0) receiveSync(noteId, id, encoding.toUint8Array(encoder));
    },
    sendAwareness: () => {},
  };
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin === "server") return;
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, update);
    receiveSync(noteId, id, encoding.toUint8Array(encoder));
  });
  const join = async () => {
    await joinNote(noteId, peer);
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep1(encoder, doc);
    receiveSync(noteId, id, encoding.toUint8Array(encoder));
  };
  return {
    doc,
    join,
    text: () => doc.getXmlFragment(NOTE_FRAGMENT).toString(),
  };
}

/** Write a paragraph the way BlockNote stores it. */
function addParagraph(doc: Y.Doc, text: string) {
  const fragment = doc.getXmlFragment(NOTE_FRAGMENT);
  const container = new Y.XmlElement("blockContainer");
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(text)]);
  container.insert(0, [paragraph]);
  fragment.push([container]);
}

describe("live note editing", () => {
  it("syncs edits between editors and saves the document (and searchable text) when the last one leaves", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const note = await newNote(agent, {
      spaceId: await newSpace(agent),
      title: "Retro",
    });

    const a = client("a", user.id, note.id);
    const b = client("b", user.id, note.id);
    await a.join();
    await b.join();
    addParagraph(a.doc, "What went well");
    addParagraph(b.doc, "Ship faster");
    expect(a.text()).toBe(b.text());
    expect(a.text()).toContain("What went well");
    expect(a.text()).toContain("Ship faster");

    await leaveNote(note.id, "a");
    expect(isNoteOpen(note.id)).toBe(true);
    await leaveNote(note.id, "b");
    expect(isNoteOpen(note.id)).toBe(false);

    const saved = await prisma.note.findUniqueOrThrow({
      where: { id: note.id },
    });
    expect(saved.text).toContain("Ship faster");
    expect(saved.updatedById).toBe(user.id);
    expect((await agent.get("/api/v1/notes?q=went%20well").expect(200)).body.notes[0]).toMatchObject({
      id: note.id,
      snippet: expect.stringContaining("What went well"),
    });

    // A newcomer gets the saved document.
    const c = client("c", user.id, note.id);
    await c.join();
    expect(c.text()).toBe(a.text());
    await leaveNote(note.id, "c");
  });
});

describe("note history", () => {
  it("keeps a version when the last editor leaves, about every 10 minutes while editing, and only when the text changed", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const note = await newNote(agent, { spaceId: await newSpace(agent), title: "Plan" });
    const versions = async () => (await agent.get(`/api/v1/notes/${note.id}/versions`).expect(200)).body.versions;
    expect(await versions()).toEqual([]); // nothing written yet

    const a = client("a", user.id, note.id);
    await a.join();
    addParagraph(a.doc, "First draft");
    await leaveNote(note.id, "a");
    const [first] = await versions();
    expect(first).toMatchObject({ reason: "edit", title: "Plan", createdBy: { id: user.id }, preview: "First draft" });

    // Opened and closed without changes: no new version.
    await a.join();
    await leaveNote(note.id, "a");
    expect(await versions()).toHaveLength(1);

    // While editing: one version per 10 minutes at most.
    const saved = await asSystem(() => prisma.note.update({ where: { id: note.id }, data: { text: "First draft, longer" } }));
    expect(await asSystem(() => versionAfterEdit(saved, user.id))).toBeNull();
    expect(await asSystem(() => versionAfterEdit(saved, user.id, { now: new Date(Date.now() + 11 * 60_000) }))).not.toBeNull();
    expect(await versions()).toHaveLength(2);
  });

  it("restores an old version, live for people editing, and keeps what was there as a version first", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const note = await newNote(agent, { spaceId: await newSpace(agent), title: "Strategy", markdown: "# Goals\n\nRaise 100k" });
    const [created] = (await agent.get(`/api/v1/notes/${note.id}/versions`).expect(200)).body.versions;
    expect(created.preview).toContain("Raise 100k");

    const a = client("a", user.id, note.id);
    await a.join();
    addParagraph(a.doc, "Unsaved idea");
    await agent.patch(`/api/v1/notes/${note.id}`).send({ title: "Strategy v2" }).expect(200);

    const detail = (await agent.get(`/api/v1/notes/${note.id}/versions/${created.id}`).expect(200)).body.version;
    expect(detail.text).toContain("Raise 100k");
    expect(detail.ydoc.length).toBeGreaterThan(0);

    const restored = (await agent.post(`/api/v1/notes/${note.id}/versions/${created.id}/restore`).expect(200)).body.note;
    expect(restored.title).toBe("Strategy");
    expect(a.text()).toContain("Raise 100k");
    expect(a.text()).not.toContain("Unsaved idea"); // the editor sees the restore straight away

    const after = (await agent.get(`/api/v1/notes/${note.id}/versions`).expect(200)).body.versions;
    expect(after[0]).toMatchObject({ reason: "before-restore", title: "Strategy v2", preview: expect.stringContaining("Unsaved idea") });
    await leaveNote(note.id, "a");
    expect((await prisma.note.findUniqueOrThrow({ where: { id: note.id } })).text).not.toContain("Unsaved idea");
  });

  it("is only for people who can see the note", async () => {
    const { agent } = await signedIn("u@x.io");
    const note = await newNote(agent, { spaceId: await newSpace(agent), markdown: "Secret plan" });
    const [v] = (await agent.get(`/api/v1/notes/${note.id}/versions`).expect(200)).body.versions;
    await createCompany("other");
    const other = await signedIn("o@y.io", "ADMIN", "other");
    await other.agent.get(`/api/v1/notes/${note.id}/versions`).expect(404);
    await other.agent.get(`/api/v1/notes/${note.id}/versions/${v.id}`).expect(404);
    await other.agent.post(`/api/v1/notes/${note.id}/versions/${v.id}/restore`).expect(404);
  });
});

describe("note images and mentions", () => {
  it("stores images for people who can see the note, and notifies mentioned teammates once", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const carol = await signedIn("carol@x.io");
    const note = await newNote(alice.agent, {
      spaceId: await newSpace(alice.agent, {
        name: "Team",
        isPrivate: true,
        memberIds: [bob.user.id],
      }),
      title: "Launch plan",
    });
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b40000000049454e44ae426082", "hex");

    const { url } = (await alice.agent.post(`/api/v1/notes/${note.id}/images`).set("Content-Type", "image/png").send(png).expect(201)).body;
    expect(url).toMatch(new RegExp(`^/api/v1/notes/${note.id}/images/[a-f0-9]{24}\\.png$`));
    const got = await bob.agent.get(url).expect(200);
    expect(got.headers["content-type"]).toBe("image/png");
    await carol.agent.get(url).expect(404); // not in the private space
    await alice.agent.post(`/api/v1/notes/${note.id}/images`).set("Content-Type", "text/plain").send("hi").expect(415);
    await alice.agent.get(`/api/v1/notes/${note.id}/images/..%2F..%2Fsecret.png`).expect(404);

    await alice.agent.post(`/api/v1/notes/${note.id}/mentions`).send({ userId: bob.user.id }).expect(204);
    await alice.agent.post(`/api/v1/notes/${note.id}/mentions`).send({ userId: bob.user.id }).expect(204); // cooldown: no second ping
    await alice.agent.post(`/api/v1/notes/${note.id}/mentions`).send({ userId: carol.user.id }).expect(400); // can't see it
    const notes = await prisma.notification.findMany({
      where: { userId: bob.user.id },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      type: "note.mention",
      payload: { noteId: note.id, title: "Launch plan", byName: "alice" },
    });
  });
});
