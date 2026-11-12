import {
  ApiError,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/genai";
import { env } from "./env";

export type { Content, FunctionDeclaration, Part };

export interface LlmRequest {
  system: string;
  contents: Content[];
  tools: FunctionDeclaration[];
  signal?: AbortSignal;
}

/** Streams the model's reply as batches of parts (text and/or function calls). */
export interface LlmClient {
  readonly model: string;
  stream(req: LlmRequest): AsyncIterable<Part[]>;
}

/** Provider trouble we explain to the user instead of crashing. */
export class LlmUnavailableError extends Error {}

/** If a model hasn't started answering by then, try the next one (thinking models can be quiet for a while). */
const FIRST_CHUNK_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 90_000;
/** How long to skip a model after it failed or stalled; rate limits (429) clear much sooner. */
const COOL_DOWN_MS = 10 * 60_000;
const RATE_LIMIT_COOL_DOWN_MS = 60_000;

/**
 * Gemini with fallback across models. A model that errors or stalls before its first chunk is
 * put on cool-down and the next is tried; once a model starts streaming we stay with it.
 */
class GeminiClient implements LlmClient {
  private ai: GoogleGenAI;
  private coolingUntil = new Map<string, number>();
  private lastUsed: string;

  constructor(
    apiKey: string,
    private models: string[],
  ) {
    // v1beta: needed for "-latest"/preview models and full function-calling support.
    this.ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
    this.lastUsed = models[0];
  }

  get model() {
    return this.lastUsed;
  }

  async *stream({
    system,
    contents,
    tools,
    signal,
  }: LlmRequest): AsyncIterable<Part[]> {
    const now = Date.now();
    const healthy = this.models.filter(
      (m) => (this.coolingUntil.get(m) ?? 0) < now,
    );
    const candidates = healthy.length ? healthy : this.models; // everything cooling: try anyway

    for (const model of candidates) {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort);
      const firstChunk = setTimeout(
        () => controller.abort(),
        FIRST_CHUNK_TIMEOUT_MS,
      );
      const overall = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      let started = false;
      try {
        const response = await this.ai.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction: system,
            tools: tools.length ? [{ functionDeclarations: tools }] : undefined,
            temperature: 0.4,
            abortSignal: controller.signal,
          },
        });
        for await (const chunk of response) {
          const parts = chunk.candidates?.[0]?.content?.parts;
          if (!parts?.length) continue;
          if (!started) {
            started = true;
            clearTimeout(firstChunk);
            this.lastUsed = model;
          }
          yield parts;
        }
        return;
      } catch (err) {
        if (signal?.aborted) throw err; // the user pressed stop
        const reason =
          err instanceof ApiError
            ? `${err.status}`
            : controller.signal.aborted
              ? "timeout"
              : String(err);
        console.warn(
          `[assistant] ${model} failed (${reason})${started ? " mid-answer" : ", trying next model"}`,
        );
        const rateLimited = err instanceof ApiError && err.status === 429;
        this.coolingUntil.set(
          model,
          Date.now() + (rateLimited ? RATE_LIMIT_COOL_DOWN_MS : COOL_DOWN_MS),
        );
        if (started) break; // can't switch models halfway through an answer
      } finally {
        clearTimeout(firstChunk);
        clearTimeout(overall);
        signal?.removeEventListener("abort", onAbort);
      }
    }
    throw new LlmUnavailableError(
      "The assistant is busy right now. Please try again in a moment.",
    );
  }
}

let override: LlmClient | null | undefined;
let client: LlmClient | null = null;

/** The configured model client, or null when no API key is set. */
export function getLlm(): LlmClient | null {
  if (override !== undefined) return override;
  if (!env.geminiApiKey) return null;
  client ??= new GeminiClient(env.geminiApiKey, env.geminiModels);
  return client;
}

/** Tests: plug in a scripted fake (or null to simulate "not configured"). */
export function setLlmForTests(fake: LlmClient | null | undefined) {
  override = fake;
}
