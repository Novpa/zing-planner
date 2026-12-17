import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { resetDb, signedIn } from "./helpers";

beforeEach(resetDb);

const at = (day: number, hour: number) => new Date(Date.UTC(2030, 0, day, hour)).toISOString();
const range = (fromDay: number, toDay: number) => `from=${at(fromDay, 0)}&to=${at(toDay, 0)}`;

describe("events", () => {
  it("creates, lists by overlap, moves, and deletes", async () => {
    const { agent } = await signedIn("u@x.io");
    const { body } = await agent
      .post("/api/v1/events")
      .send({ title: "Standup", startAt: at(10, 9), endAt: at(10, 10) })
      .expect(201);
    await agent.post("/api/v1/events").send({ title: "Late night", startAt: at(10, 23), endAt: at(11, 1) }).expect(201);

    const day10 = (await agent.get(`/api/v1/events?${range(10, 11)}`).expect(200)).body.events;
    expect(day10.map((e: { title: string }) => e.title)).toEqual(["Standup", "Late night"]);
    // An event spilling past midnight shows up on the next day too.
    const day11 = (await agent.get(`/api/v1/events?${range(11, 12)}`).expect(200)).body.events;
    expect(day11.map((e: { title: string }) => e.title)).toEqual(["Late night"]);

    await agent.patch(`/api/v1/events/${body.event.id}`).send({ startAt: at(10, 14), endAt: at(10, 15) }).expect(200);
    // Moving only the start past the existing end is rejected.
    await agent.patch(`/api/v1/events/${body.event.id}`).send({ startAt: at(10, 16) }).expect(400);
    await agent.delete(`/api/v1/events/${body.event.id}`).expect(204);
    expect((await agent.get(`/api/v1/events?${range(10, 11)}`)).body.events).toHaveLength(1);
  });

  it("validates ranges", async () => {
    const { agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/events").send({ title: "Backwards", startAt: at(10, 10), endAt: at(10, 9) }).expect(400);
    await agent.post("/api/v1/events").send({ startAt: at(10, 9), endAt: at(10, 10) }).expect(400); // no title, no task
    await agent.get(`/api/v1/events?${range(1, 1)}`).expect(400);
    await agent.get(`/api/v1/events?from=${at(1, 0)}&to=2031-01-01`).expect(400); // > 100 days
  });

  it("schedules a task: title defaults to the task, and the task reports its next block", async () => {
    const { agent } = await signedIn("u@x.io");
    const task = (await agent.post("/api/v1/tasks").send({ title: "Write report" })).body.task;
    const other = (await agent.post("/api/v1/tasks").send({ title: "Not scheduled" })).body.task;
    expect(task.nextBlock).toBeNull();

    const { body } = await agent.post("/api/v1/events").send({ taskId: task.id, startAt: at(10, 9), endAt: at(10, 11) }).expect(201);
    expect(body.event).toMatchObject({ title: "Write report", taskId: task.id, task: { title: "Write report", status: "TODO" } });

    const detail = (await agent.get(`/api/v1/tasks/${task.id}`)).body.task;
    expect(detail.nextBlock).toEqual({ eventId: body.event.id, startAt: at(10, 9), endAt: at(10, 11) });

    const unscheduled = (await agent.get("/api/v1/tasks?unscheduled=true")).body.tasks;
    expect(unscheduled.map((t: { id: string }) => t.id)).toEqual([other.id]);
  });

  it("enforces ownership and team-view rights", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const { agent: manager } = await signedIn("m@x.io", "MANAGER");
    const { body } = await aliceAgent.post("/api/v1/events").send({ title: "Focus", startAt: at(10, 9), endAt: at(10, 10) });

    await bob.get(`/api/v1/events?${range(10, 11)}&userId=${alice.id}`).expect(403);
    const seen = (await manager.get(`/api/v1/events?${range(10, 11)}&userId=${alice.id}`).expect(200)).body.events;
    expect(seen).toHaveLength(1);

    // Viewing is read-only: nobody else can edit or delete Alice's event.
    await manager.patch(`/api/v1/events/${body.event.id}`).send({ title: "Mine now" }).expect(404);
    await bob.delete(`/api/v1/events/${body.event.id}`).expect(404);

    // Can't schedule a task you can't see.
    const privateTask = (await aliceAgent.post("/api/v1/tasks").send({ title: "Private" })).body.task;
    await bob.post("/api/v1/events").send({ taskId: privateTask.id, startAt: at(10, 9), endAt: at(10, 10) }).expect(404);
  });

  it("shows managers everyone's calendar together, with others' Google events as Busy", async () => {
    const manager = await signedIn("boss@x.io", "MANAGER");
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const at10 = { startAt: at(10, 9), endAt: at(10, 10) };

    await alice.agent.post("/api/v1/events").send({ title: "Design review", ...at10 }).expect(201);
    await prisma.event.create({
      data: { title: "Doctor", description: "Room 4, bring results", ownerId: alice.user.id, source: "google", externalId: "g1", externalUrl: "https://calendar.google.com/x", startAt: new Date(at(10, 11)), endAt: new Date(at(10, 12)) },
    });
    // A block for a task in a private space the manager isn't in.
    const secret = await prisma.space.create({ data: { name: "Secret", isPrivate: true, members: { create: [{ userId: bob.user.id }] } } });
    const list = await prisma.project.create({ data: { name: "Hush", spaceId: secret.id } });
    const task = (await bob.agent.post("/api/v1/tasks").send({ title: "Surprise party", projectId: list.id }).expect(201)).body.task;
    await bob.agent.post("/api/v1/events").send({ taskId: task.id, ...at10 }).expect(201);
    await prisma.event.create({ data: { title: "Gym", ownerId: manager.user.id, source: "google", externalId: "g2", startAt: new Date(at(10, 7)), endAt: new Date(at(10, 8)) } });

    await alice.agent.get(`/api/v1/events?${range(10, 11)}&team=1`).expect(403); // members: own calendar only

    const team = (await manager.agent.get(`/api/v1/events?${range(10, 11)}&team=1`).expect(200)).body.events as {
      title: string; busy: boolean; externalUrl: string | null; task: unknown; description: string | null; owner: { name: string };
    }[];
    const byTitle = (owner: string) => team.filter((e) => e.owner.name === owner).map((e) => e.title).sort();
    expect(byTitle("alice")).toEqual(["Busy", "Design review"]);
    expect(byTitle("bob")).toEqual(["Busy"]);
    expect(byTitle("boss")).toEqual(["Gym"]); // your own Google events stay visible to you
    const busy = team.filter((e) => e.busy);
    expect(busy).toHaveLength(2);
    expect(busy.every((e) => e.externalUrl === null && e.task === null && e.description === null)).toBe(true); // notes stay private too

    // The single-person view hides the same things.
    const aliceCal = (await manager.agent.get(`/api/v1/events?${range(10, 11)}&userId=${alice.user.id}`).expect(200)).body.events;
    expect(aliceCal.map((e: { title: string }) => e.title).sort()).toEqual(["Busy", "Design review"]);
    // ...while Alice still sees her own Google event in full.
    const own = (await alice.agent.get(`/api/v1/events?${range(10, 11)}`).expect(200)).body.events;
    expect(own.map((e: { title: string }) => e.title).sort()).toEqual(["Design review", "Doctor"]);
  });

  it("turns a block into a task in a list (on create or later), linked and estimated from its length", async () => {
    const alice = await signedIn("alice@x.io");
    const carol = await signedIn("carol@x.io");
    const space = await prisma.space.create({ data: { name: "Work" } });
    const list = await prisma.project.create({ data: { name: "Launch", spaceId: space.id } });

    const created = (await alice.agent
      .post("/api/v1/events")
      .send({ title: "Write press release", description: "Quote from the CEO", startAt: at(10, 9), endAt: at(10, 10), listId: list.id })
      .expect(201)).body.event;
    expect(created).toMatchObject({ description: "Quote from the CEO", task: { title: "Write press release", project: { id: list.id } } });
    const task = (await alice.agent.get(`/api/v1/tasks/${created.taskId}`).expect(200)).body.task;
    expect(task).toMatchObject({ estimateMin: 60, assignee: { id: alice.user.id }, description: "Quote from the CEO" }); // the block's notes come along

    // Descriptions can be edited and cleared.
    expect((await alice.agent.patch(`/api/v1/events/${created.id}`).send({ description: "  Draft v2  " }).expect(200)).body.event.description).toBe("Draft v2");
    expect((await alice.agent.patch(`/api/v1/events/${created.id}`).send({ description: "" }).expect(200)).body.event.description).toBeNull();

    // An existing plain block can be added later.
    const plain = (await alice.agent.post("/api/v1/events").send({ title: "Prep slides", startAt: at(11, 14), endAt: at(11, 15) }).expect(201)).body.event;
    expect(plain.task).toBeNull();
    const linked = (await alice.agent.patch(`/api/v1/events/${plain.id}`).send({ listId: list.id }).expect(200)).body.event;
    expect(linked.task).toMatchObject({ title: "Prep slides", project: { id: list.id } });
    // Doing it again doesn't create a second task.
    await alice.agent.patch(`/api/v1/events/${plain.id}`).send({ listId: list.id }).expect(200);
    expect(await prisma.task.count({ where: { projectId: list.id } })).toBe(2);

    // Lists in private spaces you're not in can't be used.
    const secret = await prisma.space.create({ data: { name: "Secret", isPrivate: true, members: { create: [{ userId: alice.user.id }] } } });
    const hidden = await prisma.project.create({ data: { name: "Hidden", spaceId: secret.id } });
    await carol.agent.post("/api/v1/events").send({ title: "Sneak", startAt: at(12, 9), endAt: at(12, 10), listId: hidden.id }).expect(400);
    expect(await prisma.event.count({ where: { title: "Sneak" } })).toBe(0);
  });
});

describe("repeating blocks", () => {
  /** Days from the next Monday (UTC), at an hour: near today, so the series is made ahead of it. */
  const monday = (() => {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
    return d;
  })();
  const day = (n: number, hour = 9) => new Date(monday.getTime() + n * 86_400_000 + hour * 3_600_000).toISOString();
  type Block = { id: string; title: string; startAt: string; endAt: string; seriesId: string | null; repeat: { freq: string } | null };
  const list = async (agent: Awaited<ReturnType<typeof signedIn>>["agent"], from = -1, to = 60) =>
    ((await agent.get(`/api/v1/events?from=${day(from, 0)}&to=${day(to, 0)}`).expect(200)).body.events as Block[]).filter((e) => e.seriesId);
  const weekly = (count: number) => ({ freq: "weekly", ends: { type: "after", count } });

  it("make every block ahead of time, each its own event", async () => {
    const { agent } = await signedIn("u@x.io");
    const { event } = (await agent.post("/api/v1/events").send({ title: "Standup", startAt: day(0), endAt: day(0, 10), repeat: weekly(4) }).expect(201)).body;
    expect(event).toMatchObject({ title: "Standup", startAt: day(0), seriesId: expect.any(String), repeat: { freq: "weekly", interval: 1, ends: { type: "after", count: 4 } } });
    const blocks = await list(agent);
    expect(blocks.map((b) => b.startAt)).toEqual([day(0), day(7), day(14), day(21)]);
    expect(new Set(blocks.map((b) => b.seriesId)).size).toBe(1);
    // Each block has its own reminder.
    expect(await prisma.reminder.count({ where: { kind: "EVENT_START" } })).toBe(4);

    // A never-ending daily series is made about six months ahead, and further when someone looks further.
    await agent.post("/api/v1/events").send({ title: "Walk", startAt: day(1, 7), endAt: day(1, 8), repeat: { freq: "daily" } }).expect(201);
    const walks = await prisma.event.count({ where: { title: "Walk" } });
    expect(walks).toBeGreaterThan(175);
    expect(walks).toBeLessThan(190);
    await agent.get(`/api/v1/events?from=${day(250, 0)}&to=${day(260, 0)}`).expect(200);
    expect(await prisma.event.count({ where: { title: "Walk" } })).toBeGreaterThan(walks + 60);
  });

  it("change one block, the following ones, or all of them", async () => {
    const { agent } = await signedIn("u@x.io");
    const { event } = (await agent.post("/api/v1/events").send({ title: "Review", startAt: day(0), endAt: day(0, 10), repeat: weekly(4) }).expect(201)).body;
    let blocks = await list(agent);

    // Just this one: moved, still part of the series.
    await agent.patch(`/api/v1/events/${blocks[1].id}`).send({ startAt: day(8), endAt: day(8, 10), scope: "this" }).expect(200);
    blocks = await list(agent);
    expect(blocks.map((b) => b.startAt)).toEqual([day(0), day(8), day(14), day(21)]);

    // All: a new title everywhere.
    await agent.patch(`/api/v1/events/${event.id}`).send({ title: "Weekly review", scope: "all" }).expect(200);
    expect(new Set((await list(agent)).map((b) => b.title))).toEqual(new Set(["Weekly review"]));

    // This and following, an hour later: earlier blocks stay, the rest move (and keep "4 times" in total).
    blocks = await list(agent);
    await agent.patch(`/api/v1/events/${blocks[2].id}`).send({ startAt: day(14, 11), endAt: day(14, 12), scope: "following" }).expect(200);
    blocks = await list(agent);
    expect(blocks.map((b) => b.startAt)).toEqual([day(0), day(8), day(14, 11), day(21, 11)]);
    expect(new Set(blocks.map((b) => b.seriesId)).size).toBe(2);

    // A new rule from here: every day, 3 times.
    await agent.patch(`/api/v1/events/${blocks[3].id}`).send({ repeat: { freq: "daily", ends: { type: "after", count: 3 } } }).expect(200);
    blocks = await list(agent);
    expect(blocks.map((b) => b.startAt)).toEqual([day(0), day(8), day(14, 11), day(21, 11), day(22, 11), day(23, 11)]);

    // Stop repeating from the last one: it stays as a plain block.
    await agent.patch(`/api/v1/events/${blocks[5].id}`).send({ repeat: null }).expect(200);
    const all = (await agent.get(`/api/v1/events?from=${day(-1, 0)}&to=${day(60, 0)}`).expect(200)).body.events as Block[];
    expect(all.find((b) => b.startAt === day(23, 11))).toMatchObject({ seriesId: null, repeat: null });
  });

  it("delete one block, the following ones, or the whole series; a plain block can start repeating", async () => {
    const { agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/events").send({ title: "Gym", startAt: day(0, 18), endAt: day(0, 19), repeat: weekly(5) }).expect(201);
    let blocks = await list(agent);
    await agent.delete(`/api/v1/events/${blocks[1].id}`).expect(204); // just this one
    blocks = await list(agent);
    expect(blocks.map((b) => b.startAt)).toEqual([day(0, 18), day(14, 18), day(21, 18), day(28, 18)]);
    await agent.delete(`/api/v1/events/${blocks[2].id}?scope=following`).expect(204);
    expect((await list(agent)).map((b) => b.startAt)).toEqual([day(0, 18), day(14, 18)]);
    await agent.delete(`/api/v1/events/${blocks[0].id}?scope=all`).expect(204);
    expect(await list(agent)).toEqual([]);
    expect(await prisma.eventSeries.count()).toBe(0);
    expect(await prisma.reminder.count({ where: { kind: "EVENT_START" } })).toBe(0);

    const { event } = (await agent.post("/api/v1/events").send({ title: "1:1", startAt: day(2, 13), endAt: day(2, 14) }).expect(201)).body;
    await agent.patch(`/api/v1/events/${event.id}`).send({ repeat: { freq: "weekly", interval: 2, ends: { type: "after", count: 3 } } }).expect(200);
    expect((await list(agent)).map((b) => b.startAt)).toEqual([day(2, 13), day(16, 13), day(30, 13)]);
  });

  it("belong to their owner", async () => {
    const { agent } = await signedIn("u@x.io");
    const other = await signedIn("o@x.io");
    await agent.post("/api/v1/events").send({ title: "Mine", startAt: day(0), endAt: day(0, 10), repeat: weekly(3) }).expect(201);
    const [first] = await list(agent);
    await other.agent.patch(`/api/v1/events/${first.id}`).send({ title: "Ours", scope: "all" }).expect(404);
    await other.agent.delete(`/api/v1/events/${first.id}?scope=all`).expect(404);
    await agent.post("/api/v1/events").send({ title: "Bad", startAt: day(0), endAt: day(0, 10), repeat: { freq: "hourly" } }).expect(400);
    await agent.post("/api/v1/events").send({ title: "Bad", startAt: day(0), endAt: day(0, 10), repeat: { freq: "daily", ends: { type: "after", count: 0 } } }).expect(400);
  });
});
