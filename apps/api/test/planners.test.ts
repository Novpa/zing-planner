import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { testEmits } from "../src/lib/realtime";
import { forgetCompany } from "../src/services/companies.service";
import { createCompany, resetDb, signedIn, TEST_COMPANY } from "./helpers";

beforeEach(resetDb);

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];

const newSpace = async (agent: Agent, body: object) => (await agent.post("/api/v1/spaces").send(body).expect(201)).body.id as string;
const range = "from=2026-12-07T00:00:00Z&to=2026-12-14T00:00:00Z";
const block = (spaceId: string, title = "Shoot", start = "2026-12-08T09:00:00Z", end = "2026-12-08T11:00:00Z") => ({ spaceId, title, startAt: start, endAt: end });

describe("planners (Basic template)", () => {
  it("are made from one or more visible spaces, in order, and listed for everyone who can see them", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const bob = await signedIn("bob@x.io");
    const a = await newSpace(agent, { name: "Studio", emoji: "🎬" });
    const b = await newSpace(agent, { name: "Sales" });

    await agent.post("/api/v1/planners").send({ name: "Week plan", template: "basic", spaceIds: [] }).expect(400);
    await agent.post("/api/v1/planners").send({ name: "Week plan", template: "basic", spaceIds: [a, a] }).expect(400);
    await agent.post("/api/v1/planners").send({ name: "Week plan", template: "basic", spaceIds: Array.from({ length: 7 }, (_, i) => `s${i}`) }).expect(400);
    await agent.post("/api/v1/planners").send({ name: "Week plan", template: "nope", spaceIds: [a] }).expect(400);

    const { planner } = (await agent.post("/api/v1/planners").send({ name: "Week plan", template: "basic", spaceIds: [b, a] }).expect(201)).body;
    expect(planner).toMatchObject({ name: "Week plan", template: "basic", createdBy: { id: user.id }, canManage: true });
    expect(planner.spaces.map((s: { id: string }) => s.id)).toEqual([b, a]);
    expect(planner.spaces[1]).toMatchObject({ name: "Studio", emoji: "🎬" });
    expect(testEmits.some((e) => e.event === "planners:changed")).toBe(true);

    const [listed] = (await bob.agent.get("/api/v1/planners").expect(200)).body.planners;
    expect(listed).toMatchObject({ id: planner.id, canManage: false });

    // Rename and reorder; another member can't.
    await bob.agent.patch(`/api/v1/planners/${planner.id}`).send({ name: "Mine now" }).expect(403);
    const updated = (await agent.patch(`/api/v1/planners/${planner.id}`).send({ name: "Studio week", spaceIds: [a] }).expect(200)).body.planner;
    expect(updated).toMatchObject({ name: "Studio week" });
    expect(updated.spaces.map((s: { id: string }) => s.id)).toEqual([a]);

    await bob.agent.delete(`/api/v1/planners/${planner.id}`).expect(403);
    await agent.delete(`/api/v1/planners/${planner.id}`).expect(204);
    await agent.get(`/api/v1/planners/${planner.id}`).expect(404);
  });

  it("leave out private spaces you're not in, and keep them when someone else edits the planner", async () => {
    const { agent } = await signedIn("u@x.io");
    const bob = await signedIn("bob@x.io");
    const open = await newSpace(agent, { name: "Open" });
    const secret = await newSpace(agent, { name: "Secret", isPrivate: true });
    const onlySecret = (await agent.post("/api/v1/planners").send({ name: "Hidden", template: "basic", spaceIds: [secret] }).expect(201)).body.planner;
    const mixed = (await agent.post("/api/v1/planners").send({ name: "Mixed", template: "basic", spaceIds: [secret, open] }).expect(201)).body.planner;

    // Bob can't pick the private space, can't see the planner that only has it, and sees only "Open" in the other.
    await bob.agent.post("/api/v1/planners").send({ name: "Try", template: "basic", spaceIds: [secret] }).expect(404);
    await bob.agent.get(`/api/v1/planners/${onlySecret.id}`).expect(404);
    expect((await bob.agent.get("/api/v1/planners").expect(200)).body.planners.map((p: { id: string }) => p.id)).toEqual([mixed.id]);
    expect((await bob.agent.get(`/api/v1/planners/${mixed.id}`).expect(200)).body.planner.spaces.map((s: { id: string }) => s.id)).toEqual([open]);

    // An admin who isn't in the private space edits the planner: the private space stays on it.
    const admin = await signedIn("admin@x.io", "ADMIN");
    await admin.agent.patch(`/api/v1/planners/${mixed.id}`).send({ spaceIds: [open] }).expect(200);
    expect((await agent.get(`/api/v1/planners/${mixed.id}`).expect(200)).body.planner.spaces.map((s: { id: string }) => s.id)).toEqual([open, secret]);

    // Blocks on the private space are hidden from Bob too.
    const { event } = (await agent.post("/api/v1/planners/events").send(block(secret)).expect(201)).body;
    expect((await bob.agent.get(`/api/v1/planners/events?spaceIds=${secret},${open}&${range}`).expect(200)).body.events).toEqual([]);
    await bob.agent.post("/api/v1/planners/events").send(block(secret)).expect(404);
    await bob.agent.patch(`/api/v1/planners/events/${event.id}`).send({ title: "Mine" }).expect(404);
    await bob.agent.delete(`/api/v1/planners/events/${event.id}`).expect(404);
  });

  it("share each space's calendar: anyone in the space adds, moves and removes blocks", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const bob = await signedIn("bob@x.io");
    const a = await newSpace(agent, { name: "Studio" });
    const b = await newSpace(agent, { name: "Sales" });

    await agent.post("/api/v1/planners/events").send({ ...block(a), title: " " }).expect(400);
    await agent.post("/api/v1/planners/events").send(block(a, "Backwards", "2026-12-08T11:00:00Z", "2026-12-08T09:00:00Z")).expect(400);

    const shoot = (await agent.post("/api/v1/planners/events").send({ ...block(a), color: "#33b679" }).expect(201)).body.event;
    expect(shoot).toMatchObject({ spaceId: a, title: "Shoot", allDay: false, color: "#33b679", everyone: true, createdBy: { id: user.id } });
    expect(testEmits.some((e) => e.event === "space-events:changed" && (e.data as { spaceId: string }).spaceId === a)).toBe(true);
    await agent.post("/api/v1/planners/events").send(block(b, "Call")).expect(201);
    // Outside the range: not returned. Overlapping the start of the range: returned.
    await agent.post("/api/v1/planners/events").send(block(a, "Later", "2026-12-20T09:00:00Z", "2026-12-20T10:00:00Z")).expect(201);
    await agent.post("/api/v1/planners/events").send(block(a, "Overnight", "2026-12-06T22:00:00Z", "2026-12-07T02:00:00Z")).expect(201);

    const seen = (await bob.agent.get(`/api/v1/planners/events?spaceIds=${a},${b}&${range}`).expect(200)).body.events;
    expect(seen.map((e: { title: string }) => e.title)).toEqual(["Overnight", "Shoot", "Call"]);

    // Bob moves Alice's block (a PATCH moving one end must still end after the start).
    await bob.agent.patch(`/api/v1/planners/events/${shoot.id}`).send({ endAt: "2026-12-08T08:00:00Z" }).expect(400);
    const moved = (await bob.agent.patch(`/api/v1/planners/events/${shoot.id}`).send({ startAt: "2026-12-09T09:00:00Z", endAt: "2026-12-09T10:00:00Z" }).expect(200)).body.event;
    expect(moved).toMatchObject({ spaceId: a, startAt: "2026-12-09T09:00:00.000Z" });

    await bob.agent.delete(`/api/v1/planners/events/${shoot.id}`).expect(204);
    expect((await agent.get(`/api/v1/planners/events?spaceIds=${a}&${range}`).expect(200)).body.events.map((e: { title: string }) => e.title)).toEqual(["Overnight"]);

    // Deleting a planner leaves the space calendars alone.
    const { planner } = (await agent.post("/api/v1/planners").send({ name: "P", template: "basic", spaceIds: [a, b] }).expect(201)).body;
    await agent.delete(`/api/v1/planners/${planner.id}`).expect(204);
    expect(await prisma.spaceEvent.count()).toBe(3);
  });

  it("make every block a task: in the picked list, or the space's Planner list, renamed together", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const a = await newSpace(agent, { name: "Studio" });
    const b = await newSpace(agent, { name: "Sales" });
    const { folder } = (await agent.post("/api/v1/folders").send({ spaceId: a, name: "Shoots" }).expect(201)).body;
    const list = (await agent.post("/api/v1/projects").send({ name: "Bookings", spaceId: a, folderId: folder.id }).expect(201)).body.project;
    const elsewhere = (await agent.post("/api/v1/projects").send({ name: "Leads", spaceId: b }).expect(201)).body.project;

    // A list from another space is refused.
    await agent.post("/api/v1/planners/events").send({ ...block(a), listId: elsewhere.id }).expect(400);

    const picked = (await agent.post("/api/v1/planners/events").send({ ...block(a), listId: list.id }).expect(201)).body.event;
    expect(picked.task).toMatchObject({ title: "Shoot", status: "TODO", project: { id: list.id, name: "Bookings", folderName: "Shoots" } });
    const task = await prisma.task.findUniqueOrThrow({ where: { id: picked.taskId } });
    expect(task).toMatchObject({ projectId: list.id, assigneeId: user.id, estimateMin: 120 });

    // No list picked: the space's "Planner" list is made once, then reused.
    const first = (await agent.post("/api/v1/planners/events").send(block(a, "Edit")).expect(201)).body.event;
    const second = (await agent.post("/api/v1/planners/events").send(block(a, "Review")).expect(201)).body.event;
    expect(first.task.project).toMatchObject({ name: "Planner", folderName: null });
    expect(second.task.project.id).toBe(first.task.project.id);

    // Renaming the block renames the task; the task's name is what the block shows.
    await agent.patch(`/api/v1/planners/events/${picked.id}`).send({ title: "Big shoot" }).expect(200);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: picked.taskId } })).title).toBe("Big shoot");
    await agent.patch(`/api/v1/tasks/${picked.taskId}`).send({ title: "Huge shoot" }).expect(200);
    expect((await agent.get(`/api/v1/planners/events?spaceIds=${a}&${range}`).expect(200)).body.events.find((e: { id: string }) => e.id === picked.id).title).toBe("Huge shoot");

    // Coming up on the space calendar = not in "Unscheduled" (past blocks don't count, as on personal calendars).
    const unscheduled = async () => (await agent.get("/api/v1/tasks?assigneeId=me&unscheduled=true").expect(200)).body.tasks.map((t: { id: string }) => t.id);
    expect(await unscheduled()).toContain(picked.taskId);
    await agent.patch(`/api/v1/planners/events/${picked.id}`).send({ startAt: "2099-01-01T09:00:00Z", endAt: "2099-01-01T10:00:00Z" }).expect(200);
    expect(await unscheduled()).not.toContain(picked.taskId);

    // Deleting the block keeps the task.
    await agent.delete(`/api/v1/planners/events/${picked.id}`).expect(204);
    expect(await prisma.task.count({ where: { id: picked.taskId } })).toBe(1);
  });

  it("show on the personal calendar of everyone in the space, or only the people picked", async () => {
    const { agent } = await signedIn("u@x.io");
    const bob = await signedIn("bob@x.io");
    const carol = await signedIn("carol@x.io");
    const open = await newSpace(agent, { name: "Open" });
    const secret = await newSpace(agent, { name: "Secret", isPrivate: true, memberIds: [bob.user.id] });
    const personal = (who: Agent) => who.get(`/api/v1/events?${range}`).expect(200).then((r) => r.body.events.map((e: { title: string }) => e.title).sort());

    await agent.post("/api/v1/planners/events").send(block(open, "All hands")).expect(201);
    await agent.post("/api/v1/planners/events").send(block(secret, "Secret plan")).expect(201);
    const picked = (await agent.post("/api/v1/planners/events").send({ ...block(open, "Bob only"), everyone: false, attendeeIds: [bob.user.id] }).expect(201)).body.event;
    await agent.post("/api/v1/planners/events").send({ ...block(open), everyone: false, attendeeIds: ["nobody"] }).expect(400);

    expect(await personal(bob.agent)).toEqual(["All hands", "Bob only", "Secret plan"]);
    expect(await personal(carol.agent)).toEqual(["All hands"]);
    const [shared] = (await carol.agent.get(`/api/v1/events?${range}`).expect(200)).body.events;
    expect(shared).toMatchObject({ source: "space", readOnly: true, taskId: expect.any(String) });

    // Switching to everyone shows it to Carol too.
    await agent.patch(`/api/v1/planners/events/${picked.id}`).send({ everyone: true }).expect(200);
    expect(await personal(carol.agent)).toEqual(["All hands", "Bob only"]);
  });

  it("also show tasks from the space that someone scheduled on their own calendar, read-only", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const bob = await signedIn("bob@x.io");
    const a = await newSpace(agent, { name: "Studio" });
    const list = (await agent.post("/api/v1/projects").send({ name: "Bookings", spaceId: a }).expect(201)).body.project;
    const task = (await agent.post("/api/v1/tasks").send({ title: "Prep", projectId: list.id }).expect(201)).body.task;
    await agent.post("/api/v1/events").send({ taskId: task.id, startAt: "2026-12-10T09:00:00Z", endAt: "2026-12-10T10:00:00Z" }).expect(201);
    await agent.post("/api/v1/events").send({ title: "Dentist", startAt: "2026-12-10T12:00:00Z", endAt: "2026-12-10T13:00:00Z" }).expect(201);

    const cal = (await bob.agent.get(`/api/v1/planners/events?spaceIds=${a}&${range}`).expect(200)).body;
    expect(cal.taskBlocks).toHaveLength(1);
    expect(cal.taskBlocks[0]).toMatchObject({ spaceId: a, title: "Prep", readOnly: true, owner: { id: user.id }, task: { id: task.id } });
  });

  it("are off when the company doesn't have Templates, and other companies can't see them", async () => {
    const { agent } = await signedIn("u@x.io");
    const a = await newSpace(agent, { name: "Studio" });
    const { planner } = (await agent.post("/api/v1/planners").send({ name: "P", template: "basic", spaceIds: [a] }).expect(201)).body;
    const { event } = (await agent.post("/api/v1/planners/events").send(block(a)).expect(201)).body;

    await createCompany("other");
    const outsider = await signedIn("o@other.io", "ADMIN", "other");
    await outsider.agent.get(`/api/v1/planners/${planner.id}`).expect(404);
    expect((await outsider.agent.get("/api/v1/planners").expect(200)).body.planners).toEqual([]);
    expect((await outsider.agent.get(`/api/v1/planners/events?spaceIds=${a}&${range}`).expect(200)).body.events).toEqual([]);
    await outsider.agent.patch(`/api/v1/planners/events/${event.id}`).send({ title: "x" }).expect(404);
    await outsider.agent.post("/api/v1/planners/events").send(block(a)).expect(404);

    await prisma.company.update({ where: { id: TEST_COMPANY }, data: { features: [] } });
    forgetCompany(TEST_COMPANY);
    await agent.get("/api/v1/planners").expect(403);
    await agent.get(`/api/v1/planners/events?spaceIds=${a}&${range}`).expect(403);
  });
});
