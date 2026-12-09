import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { testOutbox } from "../src/lib/mailer";
import { dispatchDue } from "../src/services/reminders.service";
import { sendDueDigests } from "../src/services/digest.service";
import { resetDb, signedIn } from "./helpers";

beforeEach(resetDb);

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

describe("event reminders", () => {
  it("follows the event: created, re-timed on move, cleared on delete", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const { body } = await agent.post("/api/v1/events").send({ title: "Demo", startAt: inMinutes(120), endAt: inMinutes(180) }).expect(201);

    const reminder = await prisma.reminder.findFirstOrThrow({ where: { targetId: body.event.id } });
    expect(reminder).toMatchObject({ userId: user.id, kind: "EVENT_START" });
    expect(reminder.remindAt.getTime()).toBe(new Date(body.event.startAt).getTime() - 15 * 60_000);

    await agent.patch(`/api/v1/events/${body.event.id}`).send({ startAt: inMinutes(240), endAt: inMinutes(300) }).expect(200);
    const moved = await prisma.reminder.findFirstOrThrow({ where: { targetId: body.event.id } });
    expect(moved.remindAt.getTime()).toBeGreaterThan(reminder.remindAt.getTime());

    await agent.delete(`/api/v1/events/${body.event.id}`).expect(204);
    expect(await prisma.reminder.count()).toBe(0);
  });

  it("skips all-day events, events starting too soon, and users who turned reminders off", async () => {
    const { agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/events").send({ title: "Holiday", startAt: inMinutes(60 * 24), endAt: inMinutes(60 * 48), allDay: true });
    await agent.post("/api/v1/events").send({ title: "Now-ish", startAt: inMinutes(5), endAt: inMinutes(30) });
    expect(await prisma.reminder.count()).toBe(0);

    await agent.post("/api/v1/events").send({ title: "Later", startAt: inMinutes(120), endAt: inMinutes(150) });
    expect(await prisma.reminder.count()).toBe(1);
    await agent.patch("/api/v1/users/me").send({ reminderLeadMin: 0 }).expect(200);
    expect(await prisma.reminder.count()).toBe(0); // existing reminders are resynced
  });

  it("delivers once, in-app and by email (unless email is off)", async () => {
    const { user, agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/events").send({ title: "Design review", startAt: inMinutes(60), endAt: inMinutes(90) });

    expect(await dispatchDue()).toBe(0); // not due yet
    expect(await dispatchDue(inMinutes(46))).toBe(1);
    expect(await dispatchDue(inMinutes(47))).toBe(0); // never twice

    const n = await prisma.notification.findFirstOrThrow({ where: { userId: user.id } });
    expect(n.type).toBe("event.starting");
    expect(testOutbox).toHaveLength(1);
    expect(testOutbox[0]).toMatchObject({ to: "u@x.io", subject: expect.stringContaining("Design review starts in") });

    await agent.patch("/api/v1/users/me").send({ emailNotifications: false }).expect(200);
    await agent.post("/api/v1/events").send({ title: "Quiet", startAt: inMinutes(60), endAt: inMinutes(90) });
    await dispatchDue(inMinutes(46));
    expect(await prisma.notification.count()).toBe(2);
    expect(testOutbox).toHaveLength(1);
  });
});

describe("task reminders and assignment", () => {
  it("reminds the assignee for timed due dates, follows reassignment, and stops when done", async () => {
    const { user: alice, agent } = await signedIn("alice@x.io");
    const { user: bob } = await signedIn("bob@x.io");

    await agent.post("/api/v1/tasks").send({ title: "Date only", dueAt: inMinutes(60 * 24) });
    expect(await prisma.reminder.count()).toBe(0); // date-only tasks go in the morning digest instead

    const task = (await agent.post("/api/v1/tasks").send({ title: "Ship", dueAt: inMinutes(120), dueHasTime: true })).body.task;
    expect((await prisma.reminder.findFirstOrThrow()).userId).toBe(alice.id);

    await agent.patch(`/api/v1/tasks/${task.id}`).send({ assigneeId: bob.id }).expect(200);
    expect((await prisma.reminder.findMany()).map((r) => r.userId)).toEqual([bob.id]);

    await agent.patch(`/api/v1/tasks/${task.id}`).send({ status: "DONE" }).expect(200);
    expect(await prisma.reminder.count()).toBe(0);
  });

  it("notifies people when someone else assigns them a task", async () => {
    const { agent: alice } = await signedIn("alice@x.io");
    const { user: bob, agent: bobAgent } = await signedIn("bob@x.io");

    await alice.post("/api/v1/tasks").send({ title: "Mine" }); // self: no notification
    await alice.post("/api/v1/tasks").send({ title: "Review PR", assigneeId: bob.id });

    const { body } = await bobAgent.get("/api/v1/notifications").expect(200);
    expect(body.unreadCount).toBe(1);
    expect(body.notifications[0]).toMatchObject({ type: "task.assigned", payload: { title: "Review PR", byName: "alice" } });
    expect(testOutbox.map((m) => m.to)).toEqual([bob.email]);
  });

  it("emails a reassigned task once, however often it goes back and forth", async () => {
    const { user: alice, agent } = await signedIn("alice@x.io");
    const { user: bob, agent: bobAgent } = await signedIn("bob@x.io");
    const task = (await agent.post("/api/v1/tasks").send({ title: "Ping-pong", assigneeId: bob.id })).body.task;
    for (let i = 0; i < 3; i++) {
      await agent.patch(`/api/v1/tasks/${task.id}`).send({ assigneeId: alice.id }).expect(200);
      await agent.patch(`/api/v1/tasks/${task.id}`).send({ assigneeId: bob.id }).expect(200);
    }
    expect((await bobAgent.get("/api/v1/notifications").expect(200)).body.unreadCount).toBe(4); // the bell still shows each one
    expect(testOutbox.map((m) => m.to)).toEqual([bob.email]);
  });
});

describe("notifications API", () => {
  it("marks read individually and all at once, only for the owner", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const { agent: other } = await signedIn("other@x.io");
    const [a] = await Promise.all(
      ["one", "two", "three"].map((title) =>
        prisma.notification.create({ data: { userId: user.id, type: "task.due", payload: { taskId: "t", title, dueAt: new Date().toISOString() } } }),
      ),
    );

    await other.post(`/api/v1/notifications/${a.id}/read`).expect(404);
    await agent.post(`/api/v1/notifications/${a.id}/read`).expect(204);
    expect((await agent.get("/api/v1/notifications/unread-count")).body.unreadCount).toBe(2);
    expect((await agent.get("/api/v1/notifications?unread=true")).body.notifications).toHaveLength(2);

    await agent.post("/api/v1/notifications/read-all").expect(204);
    expect((await agent.get("/api/v1/notifications/unread-count")).body.unreadCount).toBe(0);
  });
});

describe("daily digest", () => {
  it("sends once per local morning with overdue, due today and schedule", async () => {
    const { user, agent } = await signedIn("u@x.io");
    await agent.patch("/api/v1/users/me").send({ timezone: "Asia/Jakarta" }).expect(200);
    // 09:00 in Jakarta (UTC+7) on 2030-03-04
    const morning = new Date(Date.UTC(2030, 2, 4, 2, 0));
    const early = new Date(Date.UTC(2030, 2, 4, 0, 0)); // 07:00 local

    await prisma.task.createMany({
      data: [
        { title: "Old thing", assigneeId: user.id, creatorId: user.id, dueAt: new Date(Date.UTC(2030, 2, 1)) },
        { title: "Today thing", assigneeId: user.id, creatorId: user.id, dueAt: new Date(Date.UTC(2030, 2, 4, 3)), dueHasTime: true },
        { title: "Next week", assigneeId: user.id, creatorId: user.id, dueAt: new Date(Date.UTC(2030, 2, 11)) },
      ],
    });
    await prisma.event.create({ data: { title: "Standup", ownerId: user.id, startAt: new Date(Date.UTC(2030, 2, 4, 3)), endAt: new Date(Date.UTC(2030, 2, 4, 3, 15)) } });

    expect(await sendDueDigests(early)).toBe(0);
    expect(await sendDueDigests(morning)).toBe(1);
    expect(await sendDueDigests(morning)).toBe(0);

    const mail = testOutbox[0];
    expect(mail.subject).toBe("Your day: 1 due, 1 on the calendar, 1 overdue");
    expect(mail.text).toContain("Old thing");
    expect(mail.text).toContain("Today thing (10:00 AM)"); // shown in the user's timezone
    expect(mail.text).not.toContain("Next week");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lastDigestOn).toBe("2030-03-04");
  });

  it("respects the opt-out and skips empty days", async () => {
    const { agent } = await signedIn("u@x.io");
    const morning = new Date(Date.UTC(2030, 2, 4, 9));
    expect(await sendDueDigests(morning)).toBe(0); // nothing planned
    await agent.patch("/api/v1/users/me").send({ dailyDigest: false }).expect(200);
    expect(testOutbox).toHaveLength(0);
  });
});

describe("invites and preferences", () => {
  it("emails the invite link and validates preferences", async () => {
    const { agent } = await signedIn("admin@x.io", "ADMIN");
    const { body } = await agent.post("/api/v1/users/invite").send({ email: "new@x.io", name: "Nina" }).expect(201);
    expect(testOutbox[0]).toMatchObject({ to: "new@x.io", subject: "admin invited you to Test Co on Zing Planner" });
    expect(testOutbox[0].text).toContain(body.inviteUrl);

    await agent.patch("/api/v1/users/me").send({ reminderLeadMin: 7 }).expect(400);
    await agent.patch("/api/v1/users/me").send({ timezone: "Mars/Olympus" }).expect(400);
    const me = (await agent.patch("/api/v1/users/me").send({ reminderLeadMin: 30, timezone: "Europe/Paris" }).expect(200)).body.user;
    expect(me).toMatchObject({ reminderLeadMin: 30, timezone: "Europe/Paris", emailNotifications: true, dailyDigest: true });
  });
});
