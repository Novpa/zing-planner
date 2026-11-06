import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { resetDb, signedIn } from "./helpers";

beforeEach(resetDb);

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe("timer", () => {
  it("starts, switches tasks in one click, and stops", async () => {
    const { agent } = await signedIn("u@x.io");
    const a = (await agent.post("/api/v1/tasks").send({ title: "A" })).body.task;
    const b = (await agent.post("/api/v1/tasks").send({ title: "B" })).body.task;

    expect((await agent.get("/api/v1/time-entries/current").expect(200)).body.entry).toBeNull();
    const first = (await agent.post("/api/v1/time-entries/start").send({ taskId: a.id }).expect(201)).body.entry;
    expect(first).toMatchObject({ taskId: a.id, endedAt: null, source: "TIMER", task: { title: "A" } });
    // Starting work moves the task to In progress.
    expect((await agent.get(`/api/v1/tasks/${a.id}`)).body.task.status).toBe("IN_PROGRESS");

    await agent.post("/api/v1/time-entries/start").send({ taskId: b.id }).expect(201);
    const running = await prisma.timeEntry.findMany({ where: { endedAt: null } });
    expect(running.map((e) => e.taskId)).toEqual([b.id]);

    const stopped = (await agent.post("/api/v1/time-entries/stop").expect(200)).body.entry;
    expect(stopped.endedAt).not.toBeNull();
    expect((await agent.post("/api/v1/time-entries/stop").expect(200)).body.entry).toBeNull();
    expect((await agent.get("/api/v1/time-entries/current")).body.entry).toBeNull();
  });

  it("can run without a task", async () => {
    const { agent } = await signedIn("u@x.io");
    const entry = (await agent.post("/api/v1/time-entries/start").send({ note: "Inbox zero" }).expect(201)).body.entry;
    expect(entry).toMatchObject({ taskId: null, note: "Inbox zero" });
  });

  it("is guaranteed single-running by the database", async () => {
    const { user } = await signedIn("u@x.io");
    await prisma.timeEntry.create({ data: { userId: user.id, startedAt: new Date() } });
    await expect(prisma.timeEntry.create({ data: { userId: user.id, startedAt: new Date() } })).rejects.toThrow();
  });
});

describe("time entries", () => {
  it("reports tracked minutes on tasks, including a running timer", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const task = (await agent.post("/api/v1/tasks").send({ title: "Report", estimateMin: 60 })).body.task;
    expect(task.trackedMin).toBe(0);
    await prisma.timeEntry.createMany({
      data: [
        { userId: user.id, taskId: task.id, startedAt: minutesAgo(120), endedAt: minutesAgo(90) },
        { userId: user.id, taskId: task.id, startedAt: minutesAgo(15) }, // running
      ],
    });
    const listed = (await agent.get("/api/v1/tasks")).body.tasks[0];
    expect(listed.trackedMin).toBe(45);
  });

  it("edits and deletes only your own entries, with valid ranges", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const { agent: manager } = await signedIn("m@x.io", "MANAGER");
    const entry = await prisma.timeEntry.create({ data: { userId: alice.id, startedAt: minutesAgo(60), endedAt: minutesAgo(30) } });

    await aliceAgent.patch(`/api/v1/time-entries/${entry.id}`).send({ endedAt: minutesAgo(90) }).expect(400);
    const edited = (await aliceAgent.patch(`/api/v1/time-entries/${entry.id}`).send({ endedAt: minutesAgo(20), note: "x" }).expect(200)).body.entry;
    expect(edited.durationMin).toBe(40);

    await bob.patch(`/api/v1/time-entries/${entry.id}`).send({ note: "mine" }).expect(404);
    await bob.delete(`/api/v1/time-entries/${entry.id}`).expect(404);

    const range = `from=${minutesAgo(24 * 60).toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`;
    await bob.get(`/api/v1/time-entries?${range}&userId=${alice.id}`).expect(403);
    expect((await manager.get(`/api/v1/time-entries?${range}&userId=${alice.id}`).expect(200)).body.entries).toHaveLength(1);
    expect((await aliceAgent.get(`/api/v1/time-entries?${range}`).expect(200)).body.entries).toHaveLength(1);
    await aliceAgent.get("/api/v1/time-entries").expect(400); // needs a range or a task

    await aliceAgent.delete(`/api/v1/time-entries/${entry.id}`).expect(204);
  });
});

describe("calendar suggestions", () => {
  it("suggests finished, unlogged blocks and logs them once", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const task = (await agent.post("/api/v1/tasks").send({ title: "Write spec" })).body.task;
    const mk = (title: string, startMin: number, endMin: number, extra = {}) =>
      prisma.event.create({ data: { title, ownerId: user.id, startAt: minutesAgo(startMin), endAt: minutesAgo(endMin), ...extra } });

    const spec = await mk("Write spec", 180, 120, { taskId: task.id });
    const review = await mk("Review", 100, 70);
    await mk("Future", -60, -120);
    await mk("Holiday", 3000, 1600, { allDay: true });
    const tracked = await mk("Already tracked", 60, 30);
    await prisma.timeEntry.create({ data: { userId: user.id, startedAt: minutesAgo(55), endedAt: minutesAgo(30) } });

    const titles = async () => (await agent.get("/api/v1/time-entries/suggestions").expect(200)).body.suggestions.map((s: { title: string }) => s.title);
    // "Already tracked" was mostly covered by the timer; future and all-day blocks never show.
    expect(await titles()).toEqual(["Review", "Write spec"]);

    const logged = (
      await agent.post("/api/v1/time-entries").send({ eventId: spec.id, startedAt: spec.startAt, endedAt: spec.endAt }).expect(201)
    ).body.entry;
    expect(logged).toMatchObject({ source: "CALENDAR", taskId: task.id, durationMin: 60 });
    await agent.post("/api/v1/time-entries").send({ eventId: spec.id, startedAt: spec.startAt, endedAt: spec.endAt }).expect(409);

    await agent.post(`/api/v1/time-entries/suggestions/${review.id}/dismiss`).expect(204);
    expect(await titles()).toEqual([]);
    expect(tracked).toBeTruthy();
  });

  it("won't log or dismiss someone else's event", async () => {
    const { user: alice } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const event = await prisma.event.create({ data: { title: "Alice's", ownerId: alice.id, startAt: minutesAgo(60), endAt: minutesAgo(30) } });
    await bob.post("/api/v1/time-entries").send({ eventId: event.id, startedAt: event.startAt, endedAt: event.endAt }).expect(404);
    await bob.post(`/api/v1/time-entries/suggestions/${event.id}/dismiss`).expect(404);
  });
});
