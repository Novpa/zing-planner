import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { resetDb, signedIn, spaceId } from "./helpers";

beforeEach(resetDb);

describe("projects", () => {
  it("lets anyone create a list; the first one creates a General space to hold it", async () => {
    const { agent: manager } = await signedIn("m@x.io", "MANAGER");
    const { agent: member } = await signedIn("u@x.io");

    const { body } = await member.post("/api/v1/projects").send({ name: "Website", color: "#ec4899" }).expect(201);
    expect(body.project).toMatchObject({ name: "Website", folderId: null, position: 1024 });
    const spaces = (await member.get("/api/v1/spaces").expect(200)).body.spaces;
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toMatchObject({ name: "General", isPrivate: false, lists: [{ id: body.project.id }] });
    await manager.get("/api/v1/projects").expect(200).expect((r) => expect(r.body.projects).toHaveLength(1));

    await manager.patch(`/api/v1/projects/${body.project.id}`).send({ archived: true }).expect(200);
    const list = await member.get("/api/v1/projects").expect(200);
    expect(list.body.projects).toHaveLength(0);
  });
});

describe("tasks", () => {
  it("defaults assignee to the creator and tracks completion time", async () => {
    const { user, agent } = await signedIn("u@x.io");
    const created = await agent.post("/api/v1/tasks").send({ title: "  Write spec  " }).expect(201);
    expect(created.body.task).toMatchObject({ title: "Write spec", assigneeId: user.id, status: "TODO", completedAt: null });

    const done = await agent.patch(`/api/v1/tasks/${created.body.task.id}`).send({ status: "DONE" }).expect(200);
    expect(done.body.task.completedAt).not.toBeNull();
    const reopened = await agent.patch(`/api/v1/tasks/${created.body.task.id}`).send({ status: "TODO" }).expect(200);
    expect(reopened.body.task.completedAt).toBeNull();
  });

  it("hides other people's tasks from members, but not from managers", async () => {
    const { agent: alice } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const { agent: manager } = await signedIn("m@x.io", "MANAGER");

    const { body } = await alice.post("/api/v1/tasks").send({ title: "Private" }).expect(201);
    await bob.get(`/api/v1/tasks/${body.task.id}`).expect(404);
    await bob.patch(`/api/v1/tasks/${body.task.id}`).send({ title: "hacked" }).expect(404);
    expect((await bob.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(0);
    expect((await manager.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(1);
  });

  it("shows tasks in a list to everyone who can see its space", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { agent: bobAgent } = await signedIn("bob@x.io");
    const { agent: eveAgent } = await signedIn("eve@x.io");
    // Public space: everyone sees the list's tasks, assigned to them or not.
    const project = await prisma.project.create({ data: { name: "Brand", spaceId: await spaceId() } });
    await aliceAgent.post("/api/v1/tasks").send({ title: "Logo", projectId: project.id }).expect(201);
    expect((await bobAgent.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(1);

    // Private space: only its members (Alice and Bob), not Eve.
    const secret = await prisma.space.create({ data: { name: "Secret", isPrivate: true, members: { create: [{ userId: alice.id }] } } });
    const hidden = await prisma.project.create({ data: { name: "Plans", spaceId: secret.id } });
    await aliceAgent.post("/api/v1/tasks").send({ title: "Shh", projectId: hidden.id }).expect(201);
    expect((await aliceAgent.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(2);
    expect((await bobAgent.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(1);
    expect((await eveAgent.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(1);
  });

  it("only lets the creator or a manager delete", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { agent: bobAgent } = await signedIn("bob@x.io");
    const { agent: manager } = await signedIn("m@x.io", "MANAGER");

    // Bob creates a task for Alice: Alice can see it but can't delete it.
    const { body } = await bobAgent.post("/api/v1/tasks").send({ title: "For Alice", assigneeId: alice.id }).expect(201);
    await aliceAgent.delete(`/api/v1/tasks/${body.task.id}`).expect(403);
    await manager.delete(`/api/v1/tasks/${body.task.id}`).expect(204);
  });

  it("handles subtasks: counts, inherited project, no nesting, cascade delete", async () => {
    const { agent } = await signedIn("u@x.io");
    const project = await prisma.project.create({ data: { name: "Ops", spaceId: await spaceId() } });
    const other = await prisma.project.create({ data: { name: "Other", spaceId: await spaceId() } });
    const parent = (await agent.post("/api/v1/tasks").send({ title: "Launch", projectId: project.id })).body.task;

    const a = (await agent.post("/api/v1/tasks").send({ title: "A", parentId: parent.id, projectId: other.id })).body.task;
    await agent.post("/api/v1/tasks").send({ title: "B", parentId: parent.id }).expect(201);
    expect(a.projectId).toBe(project.id);
    await agent.post("/api/v1/tasks").send({ title: "Deep", parentId: a.id }).expect(400);
    await agent.patch(`/api/v1/tasks/${a.id}`).send({ status: "DONE" }).expect(200);

    // Top-level list excludes subtasks and reports their progress.
    const list = (await agent.get("/api/v1/tasks").expect(200)).body.tasks;
    expect(list).toHaveLength(1);
    expect(list[0].subtaskCount).toEqual({ total: 2, done: 1 });

    const detail = (await agent.get(`/api/v1/tasks/${parent.id}`).expect(200)).body.task;
    expect(detail.subtasks.map((s: { title: string }) => s.title)).toEqual(["A", "B"]);

    // Moving the parent moves its subtasks.
    await agent.patch(`/api/v1/tasks/${parent.id}`).send({ projectId: other.id }).expect(200);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: a.id } })).projectId).toBe(other.id);

    await agent.delete(`/api/v1/tasks/${parent.id}`).expect(204);
    expect(await prisma.task.count()).toBe(0);
  });

  it("filters by status, due window, assignee and search", async () => {
    const { agent } = await signedIn("u@x.io");
    const { user: bob } = await signedIn("bob@x.io");
    const day = (n: number) => new Date(Date.UTC(2026, 10, n, 12)).toISOString();

    await agent.post("/api/v1/tasks").send({ title: "Yesterday", dueAt: day(5) });
    await agent.post("/api/v1/tasks").send({ title: "Today review", dueAt: day(6), dueHasTime: true });
    await agent.post("/api/v1/tasks").send({ title: "Done today", dueAt: day(6), status: "DONE" });
    await agent.post("/api/v1/tasks").send({ title: "Bob's", assigneeId: bob.id });

    const titles = async (qs: string) =>
      (await agent.get(`/api/v1/tasks?${qs}`).expect(200)).body.tasks.map((t: { title: string }) => t.title).sort();

    expect(await titles(`dueFrom=${day(6).slice(0, 10)}&dueTo=${day(7).slice(0, 10)}`)).toEqual(["Done today", "Today review"]);
    expect(await titles(`status=TODO,IN_PROGRESS&dueTo=${day(6).slice(0, 10)}`)).toEqual(["Yesterday"]);
    expect(await titles("assigneeId=me&q=REVIEW")).toEqual(["Today review"]);
    expect(await titles(`assigneeId=${bob.id}`)).toEqual(["Bob's"]);
    await agent.get("/api/v1/tasks?status=NOPE").expect(400);
  });

  it("supports reordering via position and rejects unknown assignees", async () => {
    const { agent } = await signedIn("u@x.io");
    const a = (await agent.post("/api/v1/tasks").send({ title: "A" })).body.task;
    const b = (await agent.post("/api/v1/tasks").send({ title: "B" })).body.task;
    expect(b.position).toBeGreaterThan(a.position);

    await agent.patch(`/api/v1/tasks/${b.id}`).send({ position: a.position / 2, status: "IN_PROGRESS" }).expect(200);
    const list = (await agent.get("/api/v1/tasks").expect(200)).body.tasks;
    expect(list.map((t: { title: string }) => t.title)).toEqual(["B", "A"]);

    await agent.post("/api/v1/tasks").send({ title: "X", assigneeId: "nope" }).expect(400);
  });
});
