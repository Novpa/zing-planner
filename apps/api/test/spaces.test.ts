import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { resetDb, signedIn } from "./helpers";

beforeEach(resetDb);

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];
const tree = async (agent: Agent) => (await agent.get("/api/v1/spaces").expect(200)).body.spaces;
const names = (items: { name: string }[]) => items.map((i) => i.name);

describe("spaces, folders and lists", () => {
  it("builds the sidebar tree: spaces → folders → lists, with progress counts", async () => {
    const { agent } = await signedIn("u@x.io");
    const { id: spaceId } = (await agent.post("/api/v1/spaces").send({ name: "Marketing", emoji: "📣", color: "#ec4899" }).expect(201)).body;
    const { folder } = (await agent.post("/api/v1/folders").send({ spaceId, name: "Campaigns" }).expect(201)).body;
    const launch = (await agent.post("/api/v1/projects").send({ name: "Q1 Launch", folderId: folder.id }).expect(201)).body.project;
    const brand = (await agent.post("/api/v1/projects").send({ name: "Brand guide", spaceId }).expect(201)).body.project;
    expect(launch).toMatchObject({ spaceId, folderId: folder.id });
    expect(brand).toMatchObject({ spaceId, folderId: null });

    await agent.post("/api/v1/tasks").send({ title: "Write copy", projectId: launch.id }).expect(201);
    const done = (await agent.post("/api/v1/tasks").send({ title: "Pick dates", projectId: launch.id }).expect(201)).body.task;
    await agent.patch(`/api/v1/tasks/${done.id}`).send({ status: "DONE" }).expect(200);
    await agent.post("/api/v1/tasks").send({ title: "Sub", projectId: launch.id, parentId: done.id }).expect(201); // subtasks don't count

    const [space] = await tree(agent);
    expect(space).toMatchObject({ name: "Marketing", emoji: "📣", isPrivate: false, memberIds: [] });
    expect(space.folders).toHaveLength(1);
    expect(space.folders[0].lists).toEqual([expect.objectContaining({ id: launch.id, openCount: 1, doneCount: 1 })]);
    expect(space.lists).toEqual([expect.objectContaining({ id: brand.id, openCount: 0, doneCount: 0 })]);

    // A folder in another space can't be combined with a mismatched spaceId.
    const { id: other } = (await agent.post("/api/v1/spaces").send({ name: "Ops" }).expect(201)).body;
    await agent.post("/api/v1/projects").send({ name: "Bad", spaceId: other, folderId: folder.id }).expect(400);
  });

  it("keeps private spaces, their lists and their tasks hidden from non-members, admins included", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const carol = await signedIn("carol@x.io", "MANAGER");
    const admin = await signedIn("admin@x.io", "ADMIN");

    const { id: secret } = (await alice.agent.post("/api/v1/spaces").send({ name: "Leadership", isPrivate: true, memberIds: [bob.user.id] }).expect(201)).body;
    const list = (await alice.agent.post("/api/v1/projects").send({ name: "Salaries", spaceId: secret }).expect(201)).body.project;
    const task = (await alice.agent.post("/api/v1/tasks").send({ title: "Review bands", projectId: list.id }).expect(201)).body.task;

    expect(names(await tree(bob.agent))).toEqual(["Leadership"]);
    expect((await tree(bob.agent))[0].memberIds.sort()).toEqual([alice.user.id, bob.user.id].sort());
    expect(await tree(carol.agent)).toEqual([]); // managers aren't special here
    // Private means private: admins who aren't members don't see it either.
    expect(await tree(admin.agent)).toEqual([]);
    await admin.agent.get(`/api/v1/projects/${list.id}`).expect(404);
    await admin.agent.get(`/api/v1/tasks/${task.id}`).expect(404);
    expect((await admin.agent.get("/api/v1/tasks").expect(200)).body.tasks).toEqual([]);

    await carol.agent.get(`/api/v1/projects/${list.id}`).expect(404);
    await carol.agent.get(`/api/v1/tasks/${task.id}`).expect(404);
    expect((await carol.agent.get("/api/v1/tasks").expect(200)).body.tasks).toEqual([]);
    expect((await bob.agent.get("/api/v1/tasks").expect(200)).body.tasks).toHaveLength(1);
    await carol.agent.post("/api/v1/tasks").send({ title: "Sneak", projectId: list.id }).expect(400);
    await carol.agent.patch(`/api/v1/spaces/${secret}`).send({ name: "Mine now" }).expect(404);

    // Making a space private never locks the editor out, and member changes are applied.
    await bob.agent.patch(`/api/v1/spaces/${secret}`).send({ memberIds: [carol.user.id] }).expect(204);
    expect((await tree(bob.agent))[0].memberIds.sort()).toEqual([bob.user.id, carol.user.id].sort());
    expect(await tree(alice.agent)).toEqual([]);
    expect(names(await tree(carol.agent))).toEqual(["Leadership"]);
  });

  it("moves lists between folders and spaces, and deleting a folder lifts its lists into the space", async () => {
    const { agent } = await signedIn("u@x.io");
    const { id: a } = (await agent.post("/api/v1/spaces").send({ name: "A" }).expect(201)).body;
    const { id: b } = (await agent.post("/api/v1/spaces").send({ name: "B" }).expect(201)).body;
    const { folder } = (await agent.post("/api/v1/folders").send({ spaceId: a, name: "F" }).expect(201)).body;
    const l1 = (await agent.post("/api/v1/projects").send({ name: "One", folderId: folder.id }).expect(201)).body.project;
    const l2 = (await agent.post("/api/v1/projects").send({ name: "Two", folderId: folder.id }).expect(201)).body.project;
    const l3 = (await agent.post("/api/v1/projects").send({ name: "Three", spaceId: a }).expect(201)).body.project;
    expect(l2.position).toBeGreaterThan(l1.position);

    // Out of the folder to the space's top level, with an explicit position (drag before "Three").
    const moved = (await agent.patch(`/api/v1/projects/${l1.id}`).send({ folderId: null, position: l3.position - 1 }).expect(200)).body.project;
    expect(moved).toMatchObject({ spaceId: a, folderId: null });
    expect(names((await tree(agent)).find((s: { id: string }) => s.id === a).lists)).toEqual(["One", "Three"]);

    // To another space: the folder is dropped, position goes to the end.
    expect((await agent.patch(`/api/v1/projects/${l2.id}`).send({ spaceId: b }).expect(200)).body.project).toMatchObject({ spaceId: b, folderId: null });

    // Moving a folder takes its lists along.
    const l4 = (await agent.post("/api/v1/projects").send({ name: "Four", folderId: folder.id }).expect(201)).body.project;
    await agent.patch(`/api/v1/folders/${folder.id}`).send({ spaceId: b }).expect(204);
    expect((await agent.get(`/api/v1/projects/${l4.id}`)).body.project).toMatchObject({ spaceId: b, folderId: folder.id });

    // Deleting the folder keeps the lists.
    await agent.delete(`/api/v1/folders/${folder.id}`).expect(204);
    expect((await agent.get(`/api/v1/projects/${l4.id}`)).body.project).toMatchObject({ spaceId: b, folderId: null });
    const spaceB = (await tree(agent)).find((s: { id: string }) => s.id === b);
    expect(spaceB.folders).toEqual([]);
    expect(names(spaceB.lists)).toEqual(["Two", "Four"]);
  });

  it("only lets managers/admins delete a space, and only once it's empty", async () => {
    const member = await signedIn("u@x.io");
    const manager = await signedIn("m@x.io", "MANAGER");
    const { id } = (await member.agent.post("/api/v1/spaces").send({ name: "Temp" }).expect(201)).body;
    const list = (await member.agent.post("/api/v1/projects").send({ name: "Stuff", spaceId: id }).expect(201)).body.project;

    await member.agent.delete(`/api/v1/spaces/${id}`).expect(403);
    await manager.agent.delete(`/api/v1/spaces/${id}`).expect(409); // has a list
    await manager.agent.patch(`/api/v1/projects/${list.id}`).send({ archived: true }).expect(200);
    await manager.agent.delete(`/api/v1/spaces/${id}`).expect(409); // archived lists still count
    const { id: other } = (await manager.agent.post("/api/v1/spaces").send({ name: "Keep" }).expect(201)).body;
    await manager.agent.patch(`/api/v1/projects/${list.id}`).send({ spaceId: other }).expect(200);
    await manager.agent.delete(`/api/v1/spaces/${id}`).expect(204);
    expect(await prisma.space.count()).toBe(1);
  });

  it("masks lists from private spaces in a manager's team report", async () => {
    const alice = await signedIn("alice@x.io");
    const manager = await signedIn("m@x.io", "MANAGER");
    const { id: secret } = (await alice.agent.post("/api/v1/spaces").send({ name: "Private", isPrivate: true }).expect(201)).body;
    const list = (await alice.agent.post("/api/v1/projects").send({ name: "Secret plan", spaceId: secret }).expect(201)).body.project;
    const task = (await alice.agent.post("/api/v1/tasks").send({ title: "Hush", projectId: list.id }).expect(201)).body.task;
    await alice.agent.patch(`/api/v1/tasks/${task.id}`).send({ status: "DONE" }).expect(200);

    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const { report } = (await manager.agent.get(`/api/v1/reports/summary?from=${from}&to=${to}&scope=team`).expect(200)).body;
    const rows = report.byProject as { name: string; completed: number }[];
    expect(rows.map((r) => r.name)).not.toContain("Secret plan");
    expect(rows.find((r) => r.name.includes("Private lists"))?.completed).toBe(1);
  });
});
