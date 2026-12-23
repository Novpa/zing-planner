import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AssistantStreamEvent } from "@orbit/shared";
import { chatCostUsd, transcribeCostUsd } from "../src/lib/ai-prices";
import { env } from "../src/lib/env";
import { createOpenAiClient, setLlmForTests, type LlmChunk, type LlmClient, type LlmRequest } from "../src/lib/llm";
import { prisma } from "../src/lib/prisma";
import { setSpeechForTests } from "../src/lib/speech";
import { monthKey, recordUsage } from "../src/services/ai-usage.service";
import { assistantLimiter, transcribeLimiter } from "../src/services/assistant.service";
import { resetDb, signedIn, TEST_COMPANY } from "./helpers";

/** A fake model that remembers which models each step was allowed to use. */
function fakeModel(steps: LlmChunk[][]): LlmClient & { requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  return {
    model: "gpt-5.4-mini",
    requests,
    async *stream(req) {
      requests.push(req);
      for (const chunk of steps[Math.min(requests.length - 1, steps.length - 1)]) yield chunk;
    },
  };
}
const usage = (model: string, input: number, cached: number, output: number): LlmChunk => ({ usage: { model, input, cached, output } });
const listSources: LlmChunk = { toolCall: { id: "c1", name: "list_sources", args: {} } };

function events(text: string): AssistantStreamEvent[] {
  return text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
}
const ask = (agent: Awaited<ReturnType<typeof signedIn>>["agent"], text: string, deep?: boolean) =>
  agent.post("/api/v1/assistant/chat").send({ messages: [{ role: "user", text }], deep });

const spent = async () => (await prisma.aiUsage.findMany({ where: { companyId: TEST_COMPANY }, orderBy: { model: "asc" } })).map((r) => ({ ...r, costUsd: Number(r.costUsd.toFixed(6)) }));
const setBudget = (aiBudgetUsd: number | null) => prisma.company.update({ where: { id: TEST_COMPANY }, data: { aiBudgetUsd } });

beforeEach(async () => {
  await resetDb();
  assistantLimiter.reset();
  transcribeLimiter.reset();
});
afterEach(() => {
  setLlmForTests(undefined);
  setSpeechForTests(undefined);
});

describe("AI prices", () => {
  it("charges cached input at the cached rate, matches dated snapshots, and errs high for unknown models", () => {
    // 6,000 fresh input × $0.75 + 4,000 cached × $0.075 + 2,000 output × $4.50, per million
    expect(chatCostUsd("gpt-5.4-mini", { input: 10_000, cached: 4_000, output: 2_000 })).toBeCloseTo(0.0138, 6);
    expect(chatCostUsd("gpt-5.4-mini-2026-03-17", { input: 1_000_000, cached: 0, output: 0 })).toBeCloseTo(0.75);
    expect(chatCostUsd("gpt-5.4-2026-03-05", { input: 1_000_000, cached: 0, output: 0 })).toBeCloseTo(2.5);
    expect(chatCostUsd("some-new-model", { input: 1_000_000, cached: 0, output: 0 })).toBeCloseTo(8); // dearest known (gpt-6.3-astra)
    expect(transcribeCostUsd("gpt-transcribe", 120)).toBeCloseTo(0.009);
  });
});

describe("AI usage and budgets", () => {
  it("adds each question's tokens and cost to the company's month, per model", async () => {
    setLlmForTests(fakeModel([[listSources, usage("gpt-5.4-mini", 10_000, 4_000, 2_000)], [{ text: "Done" }, usage("gpt-5.4", 20_000, 0, 1_000)]]));
    const { agent } = await signedIn("u@x.io");
    await ask(agent, "Review our tables").expect(200);
    await ask(agent, "Again").expect(200);

    const rows = await spent();
    expect(rows.map((r) => [r.model, r.kind, r.month, r.requests, Number(r.inputTokens), Number(r.cachedTokens), Number(r.outputTokens), r.costUsd])).toEqual([
      ["gpt-5.4", "chat", monthKey(), 2, 40_000, 0, 2_000, 0.13], // (20,000 × $2.50 + 1,000 × $15) per question
      ["gpt-5.4-mini", "chat", monthKey(), 1, 10_000, 4_000, 2_000, 0.0138], // the second question needed one step only
    ]);
  });

  it("records the mic's minutes", async () => {
    setSpeechForTests({ transcribe: async () => ({ text: "halo", model: "gpt-transcribe" }) });
    const { agent } = await signedIn("u@x.io");
    await agent.post("/api/v1/assistant/transcribe?seconds=40").set("Content-Type", "audio/webm").send(Buffer.from("clip")).expect(200);
    expect((await spent()).map((r) => [r.model, r.kind, r.audioSeconds, r.costUsd])).toEqual([["gpt-transcribe", "transcribe", 40, 0.003]]);
  });

  it("warns admins at 80% and pauses Zing at 100% of the monthly budget", async () => {
    setLlmForTests(fakeModel([[{ text: "Hi" }]]));
    setSpeechForTests({ transcribe: async () => ({ text: "halo", model: "gpt-transcribe" }) });
    const admin = await signedIn("admin@x.io", "ADMIN");
    const member = await signedIn("m@x.io");

    expect((await member.agent.get("/api/v1/assistant/status").expect(200)).body.budget).toBe("ok"); // no limit set
    await setBudget(10);
    await recordUsage(TEST_COMPANY, { kind: "chat", model: "gpt-5.4", input: 3_200_000, cached: 0, output: 0 }); // $8
    expect((await admin.agent.get("/api/v1/assistant/status").expect(200)).body).toMatchObject({ budget: "warning", budgetUsage: { usedUsd: 8, limitUsd: 10 } });
    const memberStatus = (await member.agent.get("/api/v1/assistant/status").expect(200)).body;
    expect(memberStatus.budget).toBe("warning");
    expect(memberStatus.budgetUsage).toBeUndefined(); // amounts are for admins
    await ask(member.agent, "hi").expect(200);

    await recordUsage(TEST_COMPANY, { kind: "chat", model: "gpt-5.4", input: 800_000, cached: 0, output: 0 }); // $10 in total
    expect((await member.agent.get("/api/v1/assistant/status").expect(200)).body.budget).toBe("reached");
    expect((await ask(member.agent, "hi").expect(429)).body.error.code).toBe("ai_budget_reached");
    await member.agent.post("/api/v1/assistant/transcribe").set("Content-Type", "audio/webm").send(Buffer.from("clip")).expect(429);

    await setBudget(null);
    await ask(member.agent, "hi").expect(200);
  });

  it("only counts this month", async () => {
    await setBudget(5);
    await prisma.aiUsage.create({ data: { companyId: TEST_COMPANY, month: "2020-01", model: "gpt-5.4", kind: "chat", requests: 1, costUsd: 50 } });
    setLlmForTests(fakeModel([[{ text: "Hi" }]]));
    const { agent } = await signedIn("u@x.io");
    await ask(agent, "hi").expect(200);
  });
});

describe("stronger model", () => {
  it("takes over once Zing reads workspace sources", async () => {
    const model = fakeModel([[listSources], [{ text: "Here's the review" }]]);
    setLlmForTests(model);
    const { agent } = await signedIn("u@x.io");
    const res = await ask(agent, "Review our sales").expect(200);
    expect(model.requests[0].models).toBeUndefined(); // the usual model first
    expect(model.requests[1].models?.[0]).toBe(env.openaiDeepModel);
    expect(model.requests[1].models).toEqual(expect.arrayContaining(env.openaiModels)); // still falls back
    expect(events(res.text).filter((e) => e.type === "deep")).toHaveLength(1);
  });

  it("is used from the start with Think harder, and not for plain questions", async () => {
    const model = fakeModel([[{ text: "Hi" }]]);
    setLlmForTests(model);
    const { agent } = await signedIn("u@x.io");
    await ask(agent, "What's due today?").expect(200);
    await ask(agent, "Plan my week", true).expect(200);
    expect(model.requests.map((r) => r.models?.[0])).toEqual([undefined, env.openaiDeepModel]);
  });

  it("isn't used once the company is near its budget", async () => {
    await setBudget(10);
    await recordUsage(TEST_COMPANY, { kind: "chat", model: "gpt-5.4", input: 3_600_000, cached: 0, output: 0 }); // $9
    const model = fakeModel([[listSources], [{ text: "ok" }]]);
    setLlmForTests(model);
    const { agent } = await signedIn("u@x.io");
    const res = await ask(agent, "Review our sales", true).expect(200);
    expect(model.requests.every((r) => r.models === undefined)).toBe(true);
    expect(events(res.text).some((e) => e.type === "deep")).toBe(false);
  });
});

describe("OpenAI client usage", () => {
  it("asks for token counts, reports them, and tries the given models first", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      const chunk = (extra: object) => `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "gpt-5.4-2026-03-05", ...extra })}\n\n`;
      const sse =
        chunk({ choices: [{ index: 0, delta: { content: "Hi" } }] }) +
        chunk({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128, prompt_tokens_details: { cached_tokens: 100 } } }) +
        "data: [DONE]\n\n";
      return new Response(sse, { headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const client = createOpenAiClient("sk-test", ["gpt-5.4-mini"], fetchImpl);
    const out: LlmChunk[] = [];
    for await (const c of client.stream({ system: "s", messages: [{ role: "user", text: "hi" }], tools: [], models: ["gpt-5.4", "gpt-5.4-mini"] })) out.push(c);
    expect(bodies[0]).toMatchObject({ model: "gpt-5.4", stream_options: { include_usage: true } });
    expect(out).toEqual([{ text: "Hi" }, { usage: { model: "gpt-5.4-2026-03-05", input: 120, cached: 100, output: 8 } }]);
  });
});
