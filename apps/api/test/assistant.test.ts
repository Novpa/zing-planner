import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AssistantStreamEvent } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { createOpenAiClient, setLlmForTests, type LlmChunk, type LlmClient, type LlmMessage, type ToolCall } from "../src/lib/llm";
import { assistantLimiter } from "../src/services/assistant.service";
import { parseLocal } from "../src/services/assistant-tools";
import { resetDb, signedIn, spaceId } from "./helpers";

/** A fake model: each step gets the conversation so far and returns the chunks to "stream". */
function fakeModel(steps: ((messages: LlmMessage[]) => LlmChunk[])[]): LlmClient & { calls: LlmMessage[][] } {
  const calls: LlmMessage[][] = [];
  return {
    model: "fake",
    calls,
    async *stream({ messages }) {
      calls.push(structuredClone(messages));
      const step = steps[Math.min(calls.length - 1, steps.length - 1)];
      for (const chunk of step(messages)) yield chunk;
    },
  };
}
const toolCall = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ name, args, id: `c-${name}` });
const call = (name: string, args: Record<string, unknown> = {}): LlmChunk => ({ toolCall: toolCall(name, args) });
const toolResults = (messages: LlmMessage[]) => messages.filter((m) => m.role === "tool").map((m) => (m as Extract<LlmMessage, { role: "tool" }>).result);
const lastToolResponse = (messages: LlmMessage[]) => toolResults(messages).at(-1) as Record<string, unknown>;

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
    expect((await agent.get("/api/v1/assistant/status").expect(200)).body).toEqual({ enabled: false, model: null, deepModel: null, budget: "ok" });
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
    // The model's own turn (its tool call) goes back before the tool result, matched by id.
    expect(model.calls[1].at(-2)).toEqual({ role: "assistant", text: "", toolCalls: [toolCall("list_tasks", { scope: "everyone" })] });
    expect(model.calls[1].at(-1)).toMatchObject({ role: "tool", callId: "c-list_tasks" });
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
        () => [call("propose_create_task", { title: "Prep demo", due: "2030-03-04T15:00", estimate_min: 45, list: "website", assignee: "morgan", priority: "HIGH" })],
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

    const responses = toolResults(model.calls[1]);
    expect(responses[0]).toEqual({ error: "Task not found" });
    expect(responses[1]).toMatchObject({ error: expect.stringContaining("Couldn't read \"next tuesday\"") });
    expect(events(res.text).some((e) => e.type === "action")).toBe(false);
  });

  it("only knows the spaces and lists the user can see", async () => {
    const { agent: alice } = await signedIn("alice@x.io");
    const { agent } = await signedIn("u@x.io");
    const newSpace = async (body: object) => (await alice.post("/api/v1/spaces").send(body).expect(201)).body.id as string;
    const newList = async (body: object) => (await alice.post("/api/v1/projects").send(body).expect(201)).body.project as { id: string };

    const secret = await newSpace({ name: "Secret Ops", isPrivate: true });
    const payroll = await newList({ name: "Payroll", spaceId: secret });
    await alice.post("/api/v1/tasks").send({ title: "Raise salaries", projectId: payroll.id }).expect(201);
    const marketing = await newSpace({ name: "Marketing" });
    const { folder } = (await alice.post("/api/v1/folders").send({ spaceId: marketing, name: "Q1" }).expect(201)).body;
    const website = await newList({ name: "Website", spaceId: marketing, folderId: folder.id });
    await alice.post("/api/v1/tasks").send({ title: "New homepage", projectId: website.id }).expect(201);

    const model = fakeModel([
      () => [
        call("list_spaces"),
        call("list_tasks", { scope: "everyone", space: "secret ops" }),
        call("list_tasks", { scope: "everyone", list: "payroll" }),
        call("list_tasks", { scope: "everyone", space: "marketing" }),
        call("propose_create_task", { title: "Fix footer", list: "Marketing › website" }),
      ],
      () => [{ text: "Done." }],
    ]);
    setLlmForTests(model);
    const res = await ask(agent, "What's going on?").expect(200);
    const [spaces, bySecretSpace, byPayroll, byMarketing] = toolResults(model.calls[1]) as Record<string, unknown>[];

    expect(spaces).toEqual({
      spaces: [{ space: "Marketing", private: false, lists: [], folders: [{ folder: "Q1", lists: [{ list: "Website", open_tasks: 1 }] }] }],
    });
    // Asking for the private space or its list: "no access", and only what they can see is offered.
    expect(bySecretSpace.error).toMatch(/no access to a space called "secret ops".*Spaces they can see: Marketing\./);
    expect(byPayroll.error).toMatch(/no access to a list called "payroll".*Lists they can see: Marketing › Q1 › Website\./);
    for (const r of [spaces, bySecretSpace, byPayroll, byMarketing]) expect(JSON.stringify(r)).not.toMatch(/Payroll|Raise salaries/);
    expect((byMarketing.tasks as { title: string; list: string }[]).map((t) => [t.title, t.list])).toEqual([["New homepage", "Website"]]);
    expect(events(res.text).find((e) => e.type === "action")).toMatchObject({ action: { type: "create_task", input: { title: "Fix footer", projectId: website.id } } });

    // A member of the private space sees it.
    const member = fakeModel([() => [call("list_spaces")], () => [{ text: "ok" }]]);
    setLlmForTests(member);
    await ask(alice, "spaces?").expect(200);
    expect((lastToolResponse(member.calls[1]).spaces as { space: string }[]).map((s) => s.space)).toEqual(["Secret Ops", "Marketing"]);
  });

  it("stops after too many tool rounds", async () => {
    const { agent } = await signedIn("u@x.io");
    setLlmForTests(fakeModel([() => [call("list_spaces")]])); // never stops asking
    const evs = events((await ask(agent, "loop").expect(200)).text);
    expect(evs.filter((e) => e.type === "status")).toHaveLength(10);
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

/** A fake OpenAI server: answers each request with a status, or streams the given chunks as server-sent events. */
function fakeOpenAi(replies: Record<string, number | object[]>) {
  const requests: { model: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push({ model: body.model, body });
    const reply = replies[body.model];
    if (typeof reply === "number") return new Response(JSON.stringify({ error: { message: "nope" } }), { status: reply, headers: { "content-type": "application/json" } });
    const sse = reply.map((c) => `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: body.model, choices: [{ index: 0, ...c }] })}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return { fetchImpl, requests };
}
const collect = async (client: LlmClient, messages: LlmMessage[] = [{ role: "user", text: "hi" }]) => {
  const out: LlmChunk[] = [];
  for await (const c of client.stream({ system: "Be nice", messages, tools: [{ name: "list_tasks", description: "Tasks", parameters: { type: "object", properties: {} } }] })) out.push(c);
  return out;
};

describe("OpenAI client", () => {
  it("streams text and puts tool calls back together from their pieces", async () => {
    const { fetchImpl, requests } = fakeOpenAi({
      "gpt-test": [
        { delta: { role: "assistant", content: "Let me " } },
        { delta: { content: "check." } },
        { delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "list_tasks", arguments: '{"sco' } }] } },
        { delta: { tool_calls: [{ index: 0, function: { arguments: 'pe":"mine"}' } }] } },
        { delta: { tool_calls: [{ index: 1, id: "call_2", type: "function", function: { name: "list_projects", arguments: "{}" } }] } },
        { delta: {}, finish_reason: "tool_calls" },
      ],
    });
    const client = createOpenAiClient("sk-test", ["gpt-test"], fetchImpl);
    const history: LlmMessage[] = [
      { role: "user", text: "hi" },
      { role: "assistant", text: "", toolCalls: [{ id: "c0", name: "list_people", args: {} }] },
      { role: "tool", callId: "c0", result: { people: [] } },
    ];
    expect(await collect(client, history)).toEqual([
      { text: "Let me " },
      { text: "check." },
      { toolCall: { id: "call_1", name: "list_tasks", args: { scope: "mine" } } },
      { toolCall: { id: "call_2", name: "list_projects", args: {} } },
    ]);
    // Sent in OpenAI's format: system prompt first, tool calls and results matched by id.
    expect(requests[0].body.messages).toEqual([
      { role: "system", content: "Be nice" },
      { role: "user", content: "hi" },
      { role: "assistant", content: null, tool_calls: [{ id: "c0", type: "function", function: { name: "list_people", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c0", content: '{"people":[]}' },
    ]);
    expect(requests[0].body).toMatchObject({ stream: true, tools: [{ type: "function", function: { name: "list_tasks" } }] });
    expect(requests[0].body.reasoning_effort).toBeUndefined(); // each model's default: the only one newer models allow with tools
  });

  it("falls back to the next model when one fails, and skips it for a while", async () => {
    const { fetchImpl, requests } = fakeOpenAi({ "gpt-5-busy": 429, "gpt-4.1-mini": [{ delta: { content: "Hi!" } }] });
    const client = createOpenAiClient("sk-test", ["gpt-5-busy", "gpt-4.1-mini"], fetchImpl);
    expect(await collect(client)).toEqual([{ text: "Hi!" }]);
    expect(requests.map((r) => r.model)).toEqual(["gpt-5-busy", "gpt-4.1-mini"]);
    expect(client.model).toBe("gpt-4.1-mini");

    await collect(client); // the busy model is cooling down: straight to the fallback
    expect(requests.map((r) => r.model)).toEqual(["gpt-5-busy", "gpt-4.1-mini", "gpt-4.1-mini"]);
  });

  it("says the assistant is busy when every model fails", async () => {
    const { fetchImpl } = fakeOpenAi({ a: 500, b: 401 });
    await expect(collect(createOpenAiClient("sk-test", ["a", "b"], fetchImpl))).rejects.toThrow(/busy right now/);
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
