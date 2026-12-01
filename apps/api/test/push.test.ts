import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { setPushSenderForTests, testPushes, type SendResult } from "../src/lib/push";
import { dispatchDue } from "../src/services/reminders.service";
import { resetDb, signedIn } from "./helpers";

beforeEach(async () => {
  await resetDb();
  setPushSenderForTests(async () => "ok"); // never touch the network
});
afterEach(() => setPushSenderForTests(null));

const device = (n: number) => ({ endpoint: `https://push.example.com/device-${n}`, keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` }, deviceLabel: `Device ${n}` });
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

describe("push notifications", () => {
  it("registers devices, sends a test, and forgets devices the browser revoked", async () => {
    const results: Record<string, SendResult> = {};
    setPushSenderForTests(async (d) => results[d.endpoint] ?? "ok");
    const { agent } = await signedIn("u@x.io");

    const empty = (await agent.get("/api/v1/push").expect(200)).body;
    expect(empty).toMatchObject({ enabled: true, devices: [] });
    expect(empty.publicKey).toBeTruthy();
    await agent.post("/api/v1/push/test").expect(409); // no devices yet

    await agent.post("/api/v1/push/subscriptions").send(device(1)).expect(204);
    await agent.post("/api/v1/push/subscriptions").send(device(2)).expect(204);
    await agent.post("/api/v1/push/subscriptions").send(device(1)).expect(204); // re-subscribing is idempotent
    expect((await agent.get("/api/v1/push")).body.devices.map((d: { label: string }) => d.label)).toEqual(["Device 1", "Device 2"]);

    results[device(2).endpoint] = "gone"; // e.g. notifications turned off in that browser
    expect((await agent.post("/api/v1/push/test").expect(200)).body).toEqual({ sent: 1 });
    expect(testPushes.map((p) => p.message.title)).toEqual(["Zing Planner notifications are on 🎉", "Zing Planner notifications are on 🎉"]);
    expect((await agent.get("/api/v1/push")).body.devices).toHaveLength(1);

    await agent.post("/api/v1/push/subscriptions/remove").send({ endpoint: device(1).endpoint }).expect(204);
    expect((await agent.get("/api/v1/push")).body.devices).toEqual([]);
  });

  it("pushes reminders with snooze info, and a snoozed reminder comes back", async () => {
    const { user, agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/push/subscriptions").send(device(1)).expect(204);
    await agent.patch("/api/v1/users/me").send({ reminderLeadMin: 15, timezone: "UTC" }).expect(200);
    const start = inMinutes(30);
    const event = (await agent.post("/api/v1/events").send({ title: "Client call", startAt: start, endAt: inMinutes(60) }).expect(201)).body.event;

    expect(await dispatchDue(inMinutes(16))).toBe(1);
    const [first] = testPushes;
    expect(first.message).toMatchObject({ title: "Client call", url: "/calendar", tag: `event-${event.id}`, reminder: { kind: "EVENT_START", targetId: event.id } });
    expect(first.message.body).toMatch(/^Starts at /);

    // "Snooze 10 min" from the notification
    const { remindAt } = (await agent.post("/api/v1/push/snooze").send({ kind: "EVENT_START", targetId: event.id, minutes: 10 }).expect(200)).body;
    expect(new Date(remindAt).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect(await dispatchDue(inMinutes(5))).toBe(0);
    // Fires again even though the call has started by then (snoozed past the start, but not over yet).
    expect(await dispatchDue(inMinutes(35))).toBe(0); // stale: the snoozed time (now+10) is > 5 min ago
    await prisma.reminder.updateMany({ where: { userId: user.id }, data: { remindAt: inMinutes(34), sentAt: null } });
    expect(await dispatchDue(inMinutes(35))).toBe(1);
    expect(testPushes).toHaveLength(2);
    // ...but not after the event is over.
    await prisma.reminder.updateMany({ where: { userId: user.id }, data: { remindAt: inMinutes(61), sentAt: null } });
    expect(await dispatchDue(inMinutes(62))).toBe(0);
  });

  it("pushes mentions and new assignments", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    await bob.agent.post("/api/v1/push/subscriptions").send(device(9)).expect(204);

    await alice.agent.post("/api/v1/tasks").send({ title: "Fix login", assigneeId: bob.user.id }).expect(201);
    const dm = (await alice.agent.post("/api/v1/chat/dm").send({ userId: bob.user.id }).expect(200)).body.channel;
    await alice.agent.post(`/api/v1/chat/channels/${dm.id}/messages`).send({ body: `hey @[bob](${bob.user.id}) look` }).expect(201);

    const titles = testPushes.map((p) => p.message.title);
    expect(titles).toContain("New task for you");
    expect(titles).toContain("alice"); // DM mention: just the sender
    expect(testPushes.find((p) => p.message.title === "alice")?.message).toMatchObject({ body: "hey @bob look", url: `/chat/${dm.id}` });
    expect(testPushes.every((p) => p.endpoint === device(9).endpoint)).toBe(true);
  });
});
