import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import jwt from "jsonwebtoken";
import { env } from "../src/lib/env";
import { setJaasForTests } from "../src/lib/jaas";
import { prisma } from "../src/lib/prisma";
import { testEmits } from "../src/lib/realtime";
import { PARTICIPANT_TIMEOUT_MS, RECORDING_TIMEOUT_MS, sweepCalls } from "../src/services/calls.service";
import { resetDb, signedIn } from "./helpers";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP_ID = "vpaas-magic-cookie-test";

beforeAll(() => setJaasForTests({ appId: APP_ID, keyId: "abc123", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }));
afterAll(() => {
  setJaasForTests(null);
  fs.rmSync(env.recordingsDir, { recursive: true, force: true });
});
beforeEach(resetDb);

async function dm() {
  const alice = await signedIn("alice@x.io");
  const bob = await signedIn("bob@x.io");
  const channel = (await alice.agent.post("/api/v1/chat/dm").send({ userId: bob.user.id }).expect(200)).body.channel;
  return { alice, bob, channel };
}

describe("calls", () => {
  it("starts one call per channel, posts it in chat, rings the other person and signs a JaaS token", async () => {
    const { alice, bob, channel } = await dm();

    const started = await alice.agent.post("/api/v1/calls").send({ channelId: channel.id }).expect(201);
    const call = started.body.call;
    expect(call).toMatchObject({ title: "alice & bob", channelId: channel.id, endedAt: null, participants: [] });
    expect(testEmits.filter((e) => e.event === "call:ringing").map((e) => e.room)).toEqual([`user:${bob.user.id}`]);
    const messages = (await bob.agent.get(`/api/v1/chat/channels/${channel.id}/messages`).expect(200)).body.messages;
    expect(messages.at(-1).body).toContain(`/calls/${call.id}`);

    // Bob pressing "Call" at the same time lands in the same room.
    const again = await bob.agent.post("/api/v1/calls").send({ channelId: channel.id }).expect(200);
    expect(again.body.call.id).toBe(call.id);

    const join = (await alice.agent.post(`/api/v1/calls/${call.id}/join`).expect(200)).body;
    expect(join.roomName).toMatch(new RegExp(`^${APP_ID}/orbit-[0-9a-f]{24}$`));
    expect(join.moderator).toBe(true);
    const claims = jwt.verify(join.jwt, publicKey, { algorithms: ["RS256"], complete: true });
    expect(claims.header.kid).toBe(`${APP_ID}/abc123`);
    expect(claims.payload).toMatchObject({
      aud: "jitsi",
      sub: APP_ID,
      room: join.roomName.split("/")[1],
      context: { user: { id: alice.user.id, moderator: "true" }, features: { recording: "false" } },
    });

    const bobJoin = (await bob.agent.post(`/api/v1/calls/${call.id}/join`).expect(200)).body;
    expect(bobJoin.moderator).toBe(false); // members who didn't start it
    const live = (await bob.agent.get(`/api/v1/calls/${call.id}`).expect(200)).body.call;
    expect(live.participants.map((p: { name: string }) => p.name)).toEqual(["alice", "bob"]);
  });

  it("keeps DM calls private and ends the call when the last person leaves", async () => {
    const { alice, bob, channel } = await dm();
    const carol = await signedIn("carol@x.io");
    const { call } = (await alice.agent.post("/api/v1/calls").send({ channelId: channel.id }).expect(201)).body;

    await carol.agent.get(`/api/v1/calls/${call.id}`).expect(404);
    await carol.agent.post(`/api/v1/calls/${call.id}/join`).expect(404);
    expect((await carol.agent.get("/api/v1/calls").expect(200)).body.calls).toEqual([]);

    await alice.agent.post(`/api/v1/calls/${call.id}/join`).expect(200);
    await bob.agent.post(`/api/v1/calls/${call.id}/join`).expect(200);
    await alice.agent.post(`/api/v1/calls/${call.id}/leave`).expect(204);
    expect((await bob.agent.get(`/api/v1/calls/${call.id}`)).body.call.endedAt).toBeNull();
    await bob.agent.post(`/api/v1/calls/${call.id}/leave`).expect(204);

    const ended = (await bob.agent.get(`/api/v1/calls/${call.id}`)).body.call;
    expect(ended.endedAt).not.toBeNull();
    await bob.agent.post(`/api/v1/calls/${call.id}/join`).expect(409);
    // The next "Call" starts a fresh room.
    const next = (await bob.agent.post("/api/v1/calls").send({ channelId: channel.id }).expect(201)).body.call;
    expect(next.id).not.toBe(call.id);
  });

  it("starts calls from your own calendar blocks only", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const event = await prisma.event.create({
      data: { title: "Sprint review", ownerId: alice.user.id, startAt: new Date(), endAt: new Date(Date.now() + 3600_000) },
    });
    await bob.agent.post("/api/v1/calls").send({ eventId: event.id }).expect(404);
    const { call } = (await alice.agent.post("/api/v1/calls").send({ eventId: event.id }).expect(201)).body;
    expect(call).toMatchObject({ title: "Sprint review", eventId: event.id });
    // Anyone in the company can join with the link.
    await bob.agent.post(`/api/v1/calls/${call.id}/join`).expect(200);
  });

  it("times out people who stop pinging and ends abandoned calls", async () => {
    const { alice, channel } = await dm();
    const { call } = (await alice.agent.post("/api/v1/calls").send({ channelId: channel.id }).expect(201)).body;
    await alice.agent.post(`/api/v1/calls/${call.id}/join`).expect(200);
    await alice.agent.post(`/api/v1/calls/${call.id}/heartbeat`).expect(204);

    await sweepCalls(new Date(Date.now() + PARTICIPANT_TIMEOUT_MS / 2));
    expect((await prisma.call.findUniqueOrThrow({ where: { id: call.id } })).endedAt).toBeNull();
    await sweepCalls(new Date(Date.now() + PARTICIPANT_TIMEOUT_MS + 1000));
    expect((await prisma.call.findUniqueOrThrow({ where: { id: call.id } })).endedAt).not.toBeNull();
  });

  it("reports when calls aren't configured", async () => {
    const { agent } = await signedIn("alice@x.io");
    expect((await agent.get("/api/v1/calls/status").expect(200)).body).toEqual({ enabled: true });
    setJaasForTests(null);
    try {
      expect((await agent.get("/api/v1/calls/status").expect(200)).body).toEqual({ enabled: false });
      await agent.post("/api/v1/calls").send({}).expect(503);
    } finally {
      setJaasForTests({ appId: APP_ID, keyId: "abc123", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() });
    }
  });
});

describe("recordings", () => {
  async function liveCall() {
    const ctx = await dm();
    const { call } = (await ctx.alice.agent.post("/api/v1/calls").send({ channelId: ctx.channel.id }).expect(201)).body;
    await ctx.alice.agent.post(`/api/v1/calls/${call.id}/join`).expect(200);
    return { ...ctx, call };
  }
  const put = (agent: Awaited<ReturnType<typeof signedIn>>["agent"], id: string, seq: number, data: string) =>
    agent.put(`/api/v1/calls/recordings/${id}/chunks/${seq}`).set("Content-Type", "application/octet-stream").send(Buffer.from(data));

  it("stores pieces in order, tells everyone it's recording, and serves the file", async () => {
    const { alice, bob, call } = await liveCall();
    await bob.agent.post(`/api/v1/calls/${call.id}/recordings`).send({ mimeType: "video/webm" }).expect(409); // not in the call

    const rec = (await alice.agent.post(`/api/v1/calls/${call.id}/recordings`).send({ mimeType: "video/webm;codecs=vp9,opus" }).expect(201)).body.recording;
    expect(rec).toMatchObject({ status: "RECORDING", sizeBytes: 0 });
    expect((await bob.agent.get(`/api/v1/calls/${call.id}`)).body.call.recording).toMatchObject({ by: { id: alice.user.id } });
    await alice.agent.post(`/api/v1/calls/${call.id}/recordings`).send({ mimeType: "video/webm" }).expect(409); // one at a time

    await put(alice.agent, rec.id, 0, "hello ").expect(200);
    await put(alice.agent, rec.id, 0, "hello ").expect(200); // retry of the same piece is ignored
    await put(alice.agent, rec.id, 2, "!!").expect(409); // gap
    await put(bob.agent, rec.id, 1, "evil").expect(404); // only the recorder uploads
    await put(alice.agent, rec.id, 1, "world").expect(200);

    const done = (await alice.agent.post(`/api/v1/calls/recordings/${rec.id}/complete`).send({ durationSec: 42 }).expect(200)).body.recording;
    expect(done).toMatchObject({ status: "READY", sizeBytes: 11, durationSec: 42 });
    await put(alice.agent, rec.id, 2, "late").expect(409);

    const file = await bob.agent.get(`/api/v1${done.fileUrl}`).expect(200);
    expect(file.headers["content-type"]).toContain("video/webm");
    expect(Buffer.from(file.body).toString()).toBe("hello world");
    const ranged = await bob.agent.get(`/api/v1${done.fileUrl}`).set("Range", "bytes=6-10").expect(206);
    expect(Buffer.from(ranged.body).toString()).toBe("world");

    const carol = await signedIn("carol@x.io");
    await carol.agent.get(`/api/v1${done.fileUrl}`).expect(404); // DM call: private

    await bob.agent.delete(`/api/v1/calls/recordings/${rec.id}`).expect(404); // only the recorder or an admin
    await alice.agent.delete(`/api/v1/calls/recordings/${rec.id}`).expect(204);
    await bob.agent.get(`/api/v1${done.fileUrl}`).expect(404);
  });

  it("keeps what was uploaded when the recorder's tab disappears", async () => {
    const { alice, call } = await liveCall();
    const kept = (await alice.agent.post(`/api/v1/calls/${call.id}/recordings`).send({ mimeType: "video/webm" }).expect(201)).body.recording;
    await put(alice.agent, kept.id, 0, "partial").expect(200);

    await sweepCalls(new Date(Date.now() + RECORDING_TIMEOUT_MS + 1000));
    const row = await prisma.callRecording.findUniqueOrThrow({ where: { id: kept.id } });
    expect(row.status).toBe("READY");

    // A recording that never got a single piece is dropped.
    await prisma.call.update({ where: { id: call.id }, data: { endedAt: null } });
    await prisma.callParticipant.updateMany({ where: { callId: call.id }, data: { leftAt: null, lastSeenAt: new Date() } });
    const empty = (await alice.agent.post(`/api/v1/calls/${call.id}/recordings`).send({ mimeType: "video/webm" }).expect(201)).body.recording;
    await alice.agent.post(`/api/v1/calls/recordings/${empty.id}/complete`).send({ durationSec: 0 }).expect(200);
    expect((await prisma.callRecording.findUniqueOrThrow({ where: { id: empty.id } })).status).toBe("FAILED");
    expect((await alice.agent.get(`/api/v1/calls/${call.id}`)).body.call.recordings.map((r: { id: string }) => r.id)).toEqual([kept.id]);
  });
});
