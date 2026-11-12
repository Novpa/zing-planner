import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AssistantStreamEvent } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { setLlmForTests, type Content, type LlmClient, type Part } from "../src/lib/llm";
import { assistantLimiter } from "../src/services/assistant.service";
import { parseLocal } from "../src/services/assistant-tools";
import { resetDb, signedIn, spaceId } from "./helpers";

/** A fake model: each step gets the conversation so far and returns the parts to "stream". */
function fakeModel(steps: ((contents: Content[]) => Part[])[]): LlmClient & { calls: Content[][] } {
  const calls: Content[][] = [];
  return {
    model: "fake",
    calls,
    async *stream({ contents }) {
      calls.push(structuredClone(contents));
      const step = steps[Math.min(calls.length - 1, steps.length - 1)];
      for (const part of step(contents)) yield [part];
    },
  };
}
const call = (name: string, args: Record<string, unknown> = {}): Part => ({ functionCall: { name, args, id: `c-${name}` } });
const lastToolResponse = (contents: Content[]) => contents[contents.length - 1].parts![0].functionResponse!.response as Record<string, unknown>;

function events(text: string): AssistantStreamEvent[] {
  return text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
}
const ask = (agent: Awaited<ReturnType<typeof signedIn>>["agent"], text: string) =>
  agent.post("/api/v1/assistant/chat").send({ messages: [{ role: "user", text }] });

beforeEach(async () => {
  await resetDb();
  assistantLimiter.reset();
});
afterEach(() => setLlmForTests(undefined));

describe("assistant", () => {
  it("is off without an API key", async () => {
    setLlmForTests(null);
    const { agent } = await signedIn("u@x.io");
    expect((await agent.get("/api/v1/assistant/status").expect(200)).body).toEqual({ enabled: false, model: null });
    await ask(agent, "hi").expect(503);
  });

  it("streams text as server-sent events", async () => {
    setLlmForTests(fakeModel([() => [{ text: "Hello " }, { text: "there!" }]]));
    const { agent } = await signedIn("u@x.io");
    const res = await ask(agent, "hi").expect(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(events(res.text)).toEqual([{ type: "text", delta: "Hello " }, { type: "text", delta: "there!" }, { type: "done" }]);
  });

  it("runs read tools with the caller's permissions and gives the results back to the model", async () => {
    const { user: alice, agent: aliceAgent } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    await aliceAgent.post("/api/v1/tasks").send({ title: "Alice's secret plan" });
    await bob.post("/api/v1/tasks").send({ title: "Bob's task" });

    const model = fakeModel([
      () => [call("list_tasks", { scope: "everyone" })],
      (c) => [{ text: `You can see ${(lastToolResponse(c).tasks as unknown[]).length} task(s).` }],
    ]);
    setLlmForTests(model);
    const res = await ask(bob, "What tasks are there?").expect(200);

    const seen = lastToolResponse(model.calls[1]).tasks as { title: string }[];
    expect(seen.map((t) => t.title)).toEqual(["Bob's task"]); // Alice's private task never reaches the model
    expect(events(res.text)).toEqual([
      { type: "status", text: "Looking at tasks…" },
      { type: "text", delta: "You can see 1 task(s)." },
      { type: "done" },
    ]);
    // The model's own turn (with any thought signature) is replayed verbatim before the tool result.
    expect(model.calls[1].at(-2)).toEqual({ role: "model", parts: [call("list_tasks", { scope: "everyone" })] });
    expect(alice).toBeTruthy();
  });

  it("only proposes changes: resolves names to ids and creates nothing", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const { user: morgan } = await signedIn("morgan.manager@x.io");
    await prisma.user.update({ where: { id: morgan.id }, data: { name: "Morgan Manager" } });
    await prisma.user.update({ where: { id: user.id }, data: { timezone: "Asia/Jakarta" } });
    const project = await prisma.project.create({ data: { name: "Website Redesign", spaceId: await spaceId() } });

    setLlmForTests(
      fakeModel([
        () => [call("propose_create_task", { title: "Prep demo", due: "2030-03-04T15:00", estimate_min: 45, project: "website", assignee: "morgan", priority: "HIGH" })],
        () => [{ text: "Drafted it, confirm below." }],
      ]),
    );
    const res = await ask(agent, "Make a task for Morgan").expect(200);
    const action = events(res.text).find((e) => e.type === "action");
    expect(action).toMatchObject({
      type: "action",
      action: {
        type: "create_task",
        summary: "Create “Prep demo” (due Mon 4 Mar, 3:00 PM, 45 min, Website Redesign, for Morgan Manager, high)",
        input: {
          title: "Prep demo",
          dueAt: "2030-03-04T08:00:00.000Z", // 15:00 in Jakarta
          dueHasTime: true,
          estimateMin: 45,
          priority: "HIGH",
          projectId: project.id,
          assigneeId: morgan.id,
        },
      },
    });
    expect(await prisma.task.count()).toBe(0);
  });

  it("hands tool errors back to the model instead of failing", async () => {
    const { agent } = await signedIn("u@x.io");
    const { agent: other } = await signedIn("other@x.io");
    const hidden = (await other.post("/api/v1/tasks").send({ title: "Not yours" })).body.task;

    const model = fakeModel([
      () => [call("propose_update_task", { task_id: hidden.id, status: "DONE" }), call("propose_schedule_block", { start: "next tuesday" })],
      () => [{ text: "I couldn't do that." }],
    ]);
    setLlmForTests(model);
    const res = await ask(agent, "Finish it").expect(200);

    const responses = model.calls[1].at(-1)!.parts!.map((p) => p.functionResponse!.response);
    expect(responses[0]).toEqual({ error: "Task not found" });
    expect(responses[1]).toMatchObject({ error: expect.stringContaining("Couldn't read \"next tuesday\"") });
    expect(events(res.text).some((e) => e.type === "action")).toBe(false);
  });

  it("stops after too many tool rounds", async () => {
    const { agent } = await signedIn("u@x.io");
    setLlmForTests(fakeModel([() => [call("list_projects")]])); // never stops asking
    const evs = events((await ask(agent, "loop").expect(200)).text);
    expect(evs.filter((e) => e.type === "status")).toHaveLength(6);
    expect(evs.at(-2)).toMatchObject({ type: "text", delta: expect.stringContaining("more steps") });
    expect(evs.at(-1)).toEqual({ type: "done" });
  });

  it("validates input and rate-limits per person", async () => {
    setLlmForTests(fakeModel([() => [{ text: "ok" }]]));
    const { agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/assistant/chat").send({ messages: [{ role: "assistant", text: "hi" }] }).expect(400);
    await agent.post("/api/v1/assistant/chat").send({ messages: [] }).expect(400);
    for (let i = 0; i < 20; i++) await ask(agent, `q${i}`).expect(200);
    await ask(agent, "one too many").expect(429);
  });
});

describe("parseLocal", () => {
  it("reads local dates and times in the user's timezone", () => {
    expect(parseLocal("2030-03-04", "Asia/Jakarta")).toEqual({ date: new Date("2030-03-03T17:00:00Z"), hasTime: false });
    expect(parseLocal("2030-03-04T09:30", "Asia/Jakarta")).toEqual({ date: new Date("2030-03-04T02:30:00Z"), hasTime: true });
    expect(parseLocal("2030-03-04T09:30:00Z", "Asia/Jakarta").date.toISOString()).toBe("2030-03-04T09:30:00.000Z");
    expect(() => parseLocal("tomorrow", "UTC")).toThrow(/Couldn't read/);
  });
});
