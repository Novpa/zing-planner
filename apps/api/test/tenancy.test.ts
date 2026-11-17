import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { closeRealtime, initRealtime, testEmits } from "../src/lib/realtime";
import { asCompany, setFallbackTenant } from "../src/lib/tenant";
import { app, createCompany, resetDb, signedIn, TEST_COMPANY } from "./helpers";

beforeEach(resetDb);

const at = (day: number, hour: number) => new Date(Date.UTC(2030, 0, day, hour)).toISOString();

/** Company A (the test company) with a bit of everything, made through the API by its admin. */
async function companyA() {
  const alice = await signedIn("alice@a.io", "ADMIN");
  const a = alice.agent;
  const spaceId = (await a.post("/api/v1/spaces").send({ name: "Roadmap" }).expect(201)).body.id as string;
  const list = (await a.post("/api/v1/projects").send({ name: "Launch", spaceId }).expect(201)).body.project;
  const task = (await a.post("/api/v1/tasks").send({ title: "Secret plan", projectId: list.id }).expect(201)).body.task;
  const note = (await a.post("/api/v1/notes").send({ spaceId, title: "Board minutes" }).expect(201)).body.note;
  const general = (await a.get("/api/v1/chat/channels").expect(200)).body.channels[0];
  const message = (await a.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: "Q3 numbers" }).expect(201)).body.message;
  const event = (
    await a
      .post("/api/v1/events")
      .send({ title: "Investor call", startAt: at(10, 9), endAt: at(10, 10) })
      .expect(201)
  ).body.event;
  await a.post("/api/v1/time-entries/start").send({ taskId: task.id }).expect(201);
  return { alice, spaceId, list, task, note, general, message, event };
}

describe("companies never see each other", () => {
  it("over every part of the REST API", async () => {
    const A = await companyA();
    await createCompany("other");
    const bob = await signedIn("bob@b.io", "ADMIN", "other");
    const b = bob.agent;

    // Spaces, lists, tasks, notes: not listed, and not reachable by id either.
    expect((await b.get("/api/v1/spaces").expect(200)).body.spaces).toEqual([]);
    await b.get(`/api/v1/spaces/${A.spaceId}`).expect(404);
    await b.get(`/api/v1/projects/${A.list.id}`).expect(404);
    expect((await b.get("/api/v1/projects").expect(200)).body.projects ?? []).toEqual([]);
    expect((await b.get("/api/v1/tasks").expect(200)).body.tasks).toEqual([]);
    await b.get(`/api/v1/tasks/${A.task.id}`).expect(404);
    await b.patch(`/api/v1/tasks/${A.task.id}`).send({ title: "Mine now" }).expect(404);
    await b.post("/api/v1/tasks").send({ title: "Sneak in", projectId: A.list.id }).expect(400);
    await b.post("/api/v1/tasks").send({ title: "For Alice", assigneeId: A.alice.user.id }).expect(400);
    await b.get(`/api/v1/notes/${A.note.id}`).expect(404);
    await b.patch(`/api/v1/notes/${A.note.id}`).send({ title: "Mine now" }).expect(404);
    expect((await b.get("/api/v1/notes?q=Board").expect(200)).body.notes).toEqual([]);
    await b.post("/api/v1/notes").send({ spaceId: A.spaceId, title: "Sneak in" }).expect(404);

    // People: only your own company.
    expect((await b.get("/api/v1/users").expect(200)).body.users.map((u: { id: string }) => u.id)).toEqual([bob.user.id]);
    await b.post("/api/v1/chat/dm").send({ userId: A.alice.user.id }).expect(404);
    await b.patch(`/api/v1/users/${A.alice.user.id}/role`).send({ role: "MEMBER" }).expect(404);

    // Chat: each company has its own #general; A's messages stay in A.
    const bobChannels = (await b.get("/api/v1/chat/channels").expect(200)).body.channels;
    expect(bobChannels).toHaveLength(1);
    expect(bobChannels[0]).toMatchObject({ name: "general" });
    expect(bobChannels[0].id).not.toBe(A.general.id);
    expect((await b.get("/api/v1/chat/channels/browse").expect(200)).body.channels.map((c: { id: string }) => c.id)).toEqual([bobChannels[0].id]);
    await b.get(`/api/v1/chat/channels/${A.general.id}/messages`).expect(404);
    await b.post(`/api/v1/chat/channels/${A.general.id}/join`).expect(404);
    await b.post(`/api/v1/chat/channels/${A.general.id}/messages`).send({ body: "hi" }).expect(404);
    await b.patch(`/api/v1/chat/messages/${A.message.id}`).send({ body: "edited" }).expect(404);
    // A channel name used in one company is free in another.
    await b.post("/api/v1/chat/channels").send({ name: "random" }).expect(201);
    await A.alice.agent.post("/api/v1/chat/channels").send({ name: "random" }).expect(201);

    // Calendar, time, reports: the team view is your company only.
    const range = `from=${at(10, 0)}&to=${at(11, 0)}`;
    expect((await b.get(`/api/v1/events?${range}&team=1`).expect(200)).body.events).toEqual([]);
    expect((await b.get(`/api/v1/events?${range}&userId=${A.alice.user.id}`).expect(200)).body.events).toEqual([]);
    await b.patch(`/api/v1/events/${A.event.id}`).send({ title: "Mine" }).expect(404);
    expect((await b.get("/api/v1/time-entries/current").expect(200)).body.entry).toBeNull();
    const report = (await b.get(`/api/v1/reports/summary?from=${at(1, 0)}&to=${at(20, 0)}&scope=team`).expect(200)).body.report;
    expect(JSON.stringify(report)).not.toContain(A.alice.user.id);

    // Live "something changed" pings go to the company's own room.
    expect(testEmits.filter((e) => e.event === "notes:changed").every((e) => e.room === `company:${TEST_COMPANY}`)).toBe(true);

    // And A still sees all of its own things.
    expect((await A.alice.agent.get(`/api/v1/tasks/${A.task.id}`).expect(200)).body.task.title).toBe("Secret plan");
  });

  it("stamps new rows with the company and refuses rows for another one", async () => {
    await createCompany("other");
    const space = await asCompany("other", () => prisma.space.create({ data: { name: "Theirs" } }));
    expect(space.companyId).toBe("other");
    expect(await prisma.space.findUnique({ where: { id: space.id } })).toBeNull(); // test code runs in the test company
    await expect(asCompany(TEST_COMPANY, () => prisma.space.create({ data: { name: "Mixed", companyId: "other" } }))).rejects.toThrow(/another company/);
    expect(await prisma.space.updateMany({ where: { id: space.id }, data: { name: "Hacked" } })).toEqual({ count: 0 });
  });

  it("refuses company data with no company at all", async () => {
    setFallbackTenant(undefined);
    try {
      await expect(prisma.user.count()).rejects.toThrow(/outside any company/);
    } finally {
      setFallbackTenant({ companyId: TEST_COMPANY });
    }
  });
});

describe("live connections stay within the company", () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer(app);
    initRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await closeRealtime();
    await new Promise((resolve) => server.close(resolve));
  });

  it("can't open another company's note, and presence only counts your company", async () => {
    const alice = await signedIn("alice@a.io");
    const spaceId = (await alice.agent.post("/api/v1/spaces").send({ name: "Docs" }).expect(201)).body.id;
    const note = (await alice.agent.post("/api/v1/notes").send({ spaceId, title: "Plan" }).expect(201)).body.note;
    await createCompany("other");
    const bob = await signedIn("bob@b.io", "MEMBER", "other");

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = connect(url, { transports: ["websocket"], extraHeaders: { cookie: bob.accessCookie }, reconnection: false });
    try {
      await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
      const ack = await new Promise<{ ok: boolean }>((resolve) => socket.emit("note:join", { noteId: note.id }, (r) => resolve(r)));
      expect(ack.ok).toBe(false);
      expect((await alice.agent.get("/api/v1/chat/presence").expect(200)).body.online).not.toContain(bob.user.id);
      expect((await bob.agent.get("/api/v1/chat/presence").expect(200)).body.online).toEqual([bob.user.id]);
    } finally {
      socket.disconnect();
    }
  });
});
