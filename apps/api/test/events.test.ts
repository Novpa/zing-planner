import { beforeEach, describe, expect, it } from "vitest";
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
});
