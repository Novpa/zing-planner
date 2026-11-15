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
