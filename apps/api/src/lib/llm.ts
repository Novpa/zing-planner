import OpenAI, { APIError } from "openai";
import type { ChatCompletionMessageParam, ChatCompletionTool } from "openai/resources/chat/completions";
import { env } from "./env";

/** A tool the model may call: JSON Schema parameters. */
export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** The conversation, independent of the provider's own message format. */
export type LlmMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls?: ToolCall[] }
  | { role: "tool"; callId: string; result: Record<string, unknown> };

/** What a model streams back: pieces of its answer, then any tool calls it wants made. */
export type LlmChunk = { text: string } | { toolCall: ToolCall };

export interface LlmRequest {
  system: string;
  messages: LlmMessage[];
  tools: ToolDeclaration[];
  signal?: AbortSignal;
}

export interface LlmClient {
  readonly model: string;
  stream(req: LlmRequest): AsyncIterable<LlmChunk>;
}

/** Provider trouble we explain to the user instead of crashing. */
export class LlmUnavailableError extends Error {}

/** If a model hasn't started answering by then, try the next one (models that think first can be quiet for a while). */
const FIRST_CHUNK_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 90_000;
/** How long to skip a model after it failed or stalled; rate limits (429) clear much sooner. */
const COOL_DOWN_MS = 10 * 60_000;
const RATE_LIMIT_COOL_DOWN_MS = 60_000;

function toOpenAi(system: string, messages: LlmMessage[]): ChatCompletionMessageParam[] {
  return [
    { role: "system", content: system },
    ...messages.map((m): ChatCompletionMessageParam => {
      if (m.role === "user") return { role: "user", content: m.text };
      if (m.role === "tool") return { role: "tool", tool_call_id: m.callId, content: JSON.stringify(m.result) };
      return {
        role: "assistant",
        content: m.text || null,
        ...(m.toolCalls?.length && {
          tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })),
        }),
      };
    }),
  ];
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {}; // the tool then reports what's missing, and the model can retry
  }
}

/**
 * OpenAI with fallback across models. A model that errors or stalls before its first chunk is
 * put on cool-down and the next is tried; once a model starts answering we stay with it.
 */
class OpenAiClient implements LlmClient {
  private ai: OpenAI;
  private coolingUntil = new Map<string, number>();
  private lastUsed: string;

  constructor(
    apiKey: string,
    private models: string[],
    fetchImpl?: typeof fetch,
  ) {
    // Retries are ours (next model), not the SDK's: a retried request would only wait longer.
    this.ai = new OpenAI({ apiKey, maxRetries: 0, ...(fetchImpl && { fetch: fetchImpl }) });
    this.lastUsed = models[0];
  }

  get model() {
    return this.lastUsed;
  }

  async *stream({ system, messages, tools, signal }: LlmRequest): AsyncIterable<LlmChunk> {
    const now = Date.now();
    const healthy = this.models.filter((m) => (this.coolingUntil.get(m) ?? 0) < now);
    const candidates = healthy.length ? healthy : this.models; // everything cooling: try anyway
    const toolList: ChatCompletionTool[] = tools.map((t) => ({ type: "function", function: t }));

    for (const model of candidates) {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort);
      const firstChunk = setTimeout(() => controller.abort(), FIRST_CHUNK_TIMEOUT_MS);
      const overall = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      let started = false;
      const begin = () => {
        if (started) return;
        started = true;
        clearTimeout(firstChunk);
        this.lastUsed = model;
      };
      try {
        const response = await this.ai.chat.completions.create(
          {
            model,
            messages: toOpenAi(system, messages),
            ...(toolList.length && { tools: toolList }),
            // No reasoning_effort: with tools, newer models (gpt-5.4…) only accept their default on this endpoint.
            stream: true,
          },
          { signal: controller.signal },
        );
        // Tool calls arrive in pieces (name first, then the arguments a few characters at a time).
        const calls = new Map<number, { id: string; name: string; args: string }>();
        for await (const chunk of response) {
          const delta = chunk.choices[0]?.delta;
          if (!delta) continue;
          if (delta.content) {
            begin();
            yield { text: delta.content };
          }
          for (const piece of delta.tool_calls ?? []) {
            begin();
            const call = calls.get(piece.index) ?? { id: "", name: "", args: "" };
            if (piece.id) call.id = piece.id;
            if (piece.function?.name) call.name += piece.function.name;
            if (piece.function?.arguments) call.args += piece.function.arguments;
            calls.set(piece.index, call);
          }
        }
        for (const [, c] of [...calls].sort(([a], [b]) => a - b)) yield { toolCall: { id: c.id, name: c.name, args: parseArgs(c.args) } };
        return;
      } catch (err) {
        if (signal?.aborted) throw err; // the user pressed stop
        const reason = err instanceof APIError ? `${err.status ?? "network"}` : controller.signal.aborted ? "timeout" : String(err);
        console.warn(`[assistant] ${model} failed (${reason})${started ? " mid-answer" : ", trying next model"}`);
        const rateLimited = err instanceof APIError && err.status === 429;
        this.coolingUntil.set(model, Date.now() + (rateLimited ? RATE_LIMIT_COOL_DOWN_MS : COOL_DOWN_MS));
        if (started) break; // can't switch models halfway through an answer
      } finally {
        clearTimeout(firstChunk);
        clearTimeout(overall);
        signal?.removeEventListener("abort", onAbort);
      }
    }
    throw new LlmUnavailableError("The assistant is busy right now. Please try again in a moment.");
  }
}

/** Tests: an OpenAI client talking to a fake server. */
export const createOpenAiClient = (apiKey: string, models: string[], fetchImpl?: typeof fetch): LlmClient => new OpenAiClient(apiKey, models, fetchImpl);

let override: LlmClient | null | undefined;
let client: LlmClient | null = null;

/** The configured model client, or null when no API key is set. */
export function getLlm(): LlmClient | null {
  if (override !== undefined) return override;
  if (!env.openaiApiKey) return null;
  client ??= new OpenAiClient(env.openaiApiKey, env.openaiModels);
  return client;
}

/** Tests: plug in a scripted fake (or null to simulate "not configured"). */
export function setLlmForTests(fake: LlmClient | null | undefined) {
  override = fake;
}
