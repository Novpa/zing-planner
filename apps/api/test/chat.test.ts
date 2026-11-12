import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { io as connect, type Socket } from "socket.io-client";
import type { ClientToServerEvents, MessageDTO, ServerToClientEvents } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { closeRealtime, initRealtime, testEmits } from "../src/lib/realtime";
import { app, resetDb, signedIn } from "./helpers";

beforeEach(resetDb);

const mention = (u: { id: string; name: string }) => `@[${u.name}](${u.id})`;

describe("channels", () => {
  it("puts everyone in #general and lets people create, browse, join and leave channels", async () => {
    const { agent: alice } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    await bob.get("/api/v1/chat/channels"); // first load adds you to #general

    const mine = (await alice.get("/api/v1/chat/channels").expect(200)).body.channels;
    expect(mine.map((c: { name: string }) => c.name)).toEqual(["general"]);

    const created = (await alice.post("/api/v1/chat/channels").send({ name: "  #Design Team ", topic: "Pixels" }).expect(201)).body.channel;
    expect(created).toMatchObject({ name: "design-team", topic: "Pixels", joined: true, memberCount: 1 });
    await bob.post("/api/v1/chat/channels").send({ name: "design-team" }).expect(409);
    await bob.post("/api/v1/chat/channels").send({ name: "no spaces allowed!" }).expect(400);

    const browse = (await bob.get("/api/v1/chat/channels/browse").expect(200)).body.channels;
    expect(browse.find((c: { name: string }) => c.name === "design-team")).toMatchObject({ joined: false });
    await bob.get(`/api/v1/chat/channels/${created.id}/messages`).expect(403); // join first
    await bob.post(`/api/v1/chat/channels/${created.id}/join`).expect(200);
    await bob.get(`/api/v1/chat/channels/${created.id}/messages`).expect(200);
    await bob.post(`/api/v1/chat/channels/${created.id}/leave`).expect(204);

    const general = mine[0];
    await bob.post(`/api/v1/chat/channels/${general.id}/leave`).expect(400); // everyone stays in #general
  });

  it("keeps one private DM per pair", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { user: bob, agent: bobAgent } = await signedIn("bob@x.io");
    const { agent: eve } = await signedIn("eve@x.io");

    const dm = (await aliceAgent.post("/api/v1/chat/dm").send({ userId: bob.id }).expect(200)).body.channel;
    expect(dm).toMatchObject({ type: "DIRECT", name: "bob", otherUser: { id: bob.id } });
    const again = (await bobAgent.post("/api/v1/chat/dm").send({ userId: alice.id }).expect(200)).body.channel;
    expect(again.id).toBe(dm.id);
    expect(again.name).toBe("alice"); // named after the *other* person

    await aliceAgent.post("/api/v1/chat/dm").send({ userId: alice.id }).expect(400);
    await eve.get(`/api/v1/chat/channels/${dm.id}/messages`).expect(404);
    await eve.post(`/api/v1/chat/channels/${dm.id}/messages`).send({ body: "hi" }).expect(404);
    await eve.post(`/api/v1/chat/channels/${dm.id}/join`).expect(404);
  });
});

describe("messages", () => {
  it("sends, pages backwards, edits and deletes with the right permissions", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const { agent: admin } = await signedIn("admin@x.io", "ADMIN");
    const general = (await aliceAgent.get("/api/v1/chat/channels")).body.channels[0];
    await bob.get("/api/v1/chat/channels");
    await admin.get("/api/v1/chat/channels");

    for (let i = 1; i <= 5; i++) await aliceAgent.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: `msg ${i}` }).expect(201);
    await aliceAgent.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: "   " }).expect(400);

    const page1 = (await bob.get(`/api/v1/chat/channels/${general.id}/messages?limit=2`).expect(200)).body;
    expect(page1.messages.map((m: MessageDTO) => m.body)).toEqual(["msg 4", "msg 5"]);
    expect(page1.hasMore).toBe(true);
    const page2 = (await bob.get(`/api/v1/chat/channels/${general.id}/messages?limit=10&before=${page1.messages[0].id}`)).body;
    expect(page2.messages.map((m: MessageDTO) => m.body)).toEqual(["msg 1", "msg 2", "msg 3"]);
    expect(page2.hasMore).toBe(false);

    const target = page1.messages[1];
    await bob.patch(`/api/v1/chat/messages/${target.id}`).send({ body: "hacked" }).expect(403);
    const edited = (await aliceAgent.patch(`/api/v1/chat/messages/${target.id}`).send({ body: "msg 5 (edited)" }).expect(200)).body.message;
    expect(edited.editedAt).not.toBeNull();

    await bob.delete(`/api/v1/chat/messages/${target.id}`).expect(403);
    await admin.delete(`/api/v1/chat/messages/${target.id}`).expect(204); // admins can moderate
    const after = (await bob.get(`/api/v1/chat/channels/${general.id}/messages?limit=1`)).body.messages[0];
    expect(after).toMatchObject({ body: "", deletedAt: expect.any(String), author: { id: alice.id } });

    // Live updates went to the channel room.
    expect(testEmits.filter((e) => e.room === `channel:${general.id}`).map((e) => e.event)).toEqual([
      ...Array(5).fill("message:new"),
      "message:updated",
      "message:updated",
    ]);
  });

  it("tracks unread counts per person and clears them on read", async () => {
    const { agent: alice } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const general = (await alice.get("/api/v1/chat/channels")).body.channels[0];
    await bob.get("/api/v1/chat/channels");

    await alice.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: "one" });
    await alice.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: "two" });

    const unread = async (agent: typeof alice) => (await agent.get("/api/v1/chat/channels")).body.channels[0].unreadCount;
    expect(await unread(bob)).toBe(2);
    expect(await unread(alice)).toBe(0); // your own messages are never unread
    await bob.post(`/api/v1/chat/channels/${general.id}/read`).expect(204);
    expect(await unread(bob)).toBe(0);
  });

  it("notifies mentioned people, and adds them to public channels so they can read it", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { user: bob, agent: bobAgent } = await signedIn("bob@x.io");
    const { user: carol } = await signedIn("carol@x.io");
    const channel = (await aliceAgent.post("/api/v1/chat/channels").send({ name: "launch" })).body.channel;

    await aliceAgent
      .post(`/api/v1/chat/channels/${channel.id}/messages`)
      .send({ body: `Hey ${mention(bob)} and ${mention(alice)}, ship it?` })
      .expect(201);

    const n = (await bobAgent.get("/api/v1/notifications")).body.notifications[0];
    expect(n).toMatchObject({ type: "chat.mention", payload: { channelName: "#launch", byName: "alice", preview: "Hey @bob and @alice, ship it?" } });
    expect(await prisma.notification.count({ where: { userId: alice.id } })).toBe(0); // never for yourself
    await bobAgent.get(`/api/v1/chat/channels/${channel.id}/messages`).expect(200); // now a member

    // In a DM, mentioning an outsider doesn't pull them in.
    const dm = (await aliceAgent.post("/api/v1/chat/dm").send({ userId: bob.id })).body.channel;
    await aliceAgent.post(`/api/v1/chat/channels/${dm.id}/messages`).send({ body: `cc ${mention(carol)}` }).expect(201);
    expect(await prisma.notification.count({ where: { userId: carol.id } })).toBe(0);
    expect(await prisma.channelMember.count({ where: { channelId: dm.id } })).toBe(2);
  });
});

describe("realtime connection", () => {
  let server: Server;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = createServer(app);
    initRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await closeRealtime();
    await new Promise((resolve) => server.close(resolve));
  });

  const open = (cookie?: string) => {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = connect(url, {
      transports: ["websocket"],
      extraHeaders: cookie ? { cookie } : {},
      reconnection: false,
    });
    sockets.push(socket);
    return socket;
  };
  const once = <T>(socket: Socket, event: string) => new Promise<T>((resolve) => socket.once(event, resolve));
  /** Resolves with the first `event` whose payload matches. */
  const waitFor = <T>(socket: Socket, event: string, match: (data: T) => boolean) =>
    new Promise<T>((resolve) => {
      const handler = (data: T) => {
        if (!match(data)) return;
        socket.off(event, handler);
        resolve(data);
      };
      socket.on(event, handler);
    });

  it("rejects connections without a valid session", async () => {
    const err = await once<Error>(open(), "connect_error");
    expect(err.message).toBe("unauthorized");
    const err2 = await once<Error>(open("orbit_at=garbage"), "connect_error");
    expect(err2.message).toBe("unauthorized");
  });

  it("accepts a short-lived socket token when there's no shared cookie (web and API on different domains)", async () => {
    const { user, agent, accessCookie } = await signedIn("alice@x.io");
    const { token } = (await agent.get("/api/v1/auth/socket-token").expect(200)).body;

    const withToken = connect(url, { transports: ["websocket"], auth: { token }, reconnection: false });
    sockets.push(withToken);
    await once(withToken, "connect");
    expect((await agent.get("/api/v1/chat/presence")).body.online).toEqual([user.id]);
    withToken.disconnect();

    // A regular access token isn't accepted as a socket token, and socket tokens aren't API sessions.
    const accessToken = accessCookie.split("=")[1];
    const wrong = connect(url, { transports: ["websocket"], auth: { token: accessToken }, reconnection: false });
    sockets.push(wrong);
    expect((await once<Error>(wrong, "connect_error")).message).toBe("unauthorized");
    await request(app).get("/api/v1/auth/me").set("Cookie", `orbit_at=${token}`).expect(401);
  });

  it("delivers messages, typing and presence to channel members live", async () => {
    const { user: alice, agent: aliceAgent, accessCookie: aliceCookie } = await signedIn("alice@x.io");
    const { agent: bobAgent, accessCookie: bobCookie } = await signedIn("bob@x.io");
    const general = (await aliceAgent.get("/api/v1/chat/channels")).body.channels[0];
    await bobAgent.get("/api/v1/chat/channels");

    const bobSocket = open(bobCookie);
    await once(bobSocket, "connect");
    const aliceOnline = waitFor<{ userId: string; online: boolean }>(bobSocket, "presence:changed", (p) => p.userId === alice.id);
    const aliceSocket = open(aliceCookie);
    await once(aliceSocket, "connect");
    expect(await aliceOnline).toEqual({ userId: alice.id, online: true });

    const received = once<MessageDTO>(bobSocket, "message:new");
    await aliceAgent.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: "live!" }).expect(201);
    expect(await received).toMatchObject({ body: "live!", author: { id: alice.id } });

    const typing = once<{ channelId: string; name: string }>(bobSocket, "typing");
    aliceSocket.emit("typing", { channelId: general.id });
    expect(await typing).toEqual({ channelId: general.id, userId: alice.id, name: "alice" });

    expect((await aliceAgent.get("/api/v1/chat/presence")).body.online).toHaveLength(2);

    const aliceOffline = waitFor<{ userId: string; online: boolean }>(bobSocket, "presence:changed", (p) => p.userId === alice.id && !p.online);
    aliceSocket.disconnect();
    expect(await aliceOffline).toEqual({ userId: alice.id, online: false });
  });
});
