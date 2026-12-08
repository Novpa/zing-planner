import OpenAI, { APIError, toFile } from "openai";
import { env } from "./env";
import { LlmUnavailableError } from "./llm";

/** Speech to text for the assistant's mic button. */
export interface SpeechToText {
  /** The words, and which model heard them (for the company's AI budget). */
  transcribe(audio: Buffer, mime: string, signal?: AbortSignal): Promise<{ text: string; model: string }>;
}

/** What browsers record (Chrome/Edge webm, Firefox ogg, Safari mp4) plus common uploads; the file name tells OpenAI the format. */
const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};
export const SPEECH_MIME_TYPES = Object.keys(EXTENSIONS);

/**
 * No fixed language: people mix Indonesian and English in one sentence. An example in that style
 * keeps the transcript in both languages instead of translating it into one.
 */
const HINT =
  "Zing Planner. Tolong buatkan task untuk follow up supplier besok jam 10, terus check my calendar for next week dan kasih summary dari table Daily sales.";
const TIMEOUT_MS = 60_000;

class OpenAiSpeech implements SpeechToText {
  private ai: OpenAI;

  constructor(
    apiKey: string,
    private models: string[],
    fetchImpl?: typeof fetch,
  ) {
    this.ai = new OpenAI({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS, ...(fetchImpl && { fetch: fetchImpl }) });
  }

  async transcribe(audio: Buffer, mime: string, signal?: AbortSignal) {
    for (const model of this.models) {
      try {
        const file = await toFile(audio, `speech.${EXTENSIONS[mime] ?? "webm"}`, { type: mime });
        const res = await this.ai.audio.transcriptions.create({ model, file, prompt: HINT }, { signal });
        return { text: res.text.trim(), model };
      } catch (err) {
        if (signal?.aborted) throw err;
        console.warn(`[assistant] transcription with ${model} failed (${err instanceof APIError ? (err.status ?? "network") : String(err)})`);
      }
    }
    throw new LlmUnavailableError("Voice input isn't working right now. Please type your question instead.");
  }
}

/** Tests: transcription against a fake server. */
export const createOpenAiSpeech = (apiKey: string, models: string[], fetchImpl?: typeof fetch): SpeechToText => new OpenAiSpeech(apiKey, models, fetchImpl);

let override: SpeechToText | null | undefined;
let client: SpeechToText | null = null;

/** The configured transcriber, or null when no OpenAI key is set. */
export function getSpeech(): SpeechToText | null {
  if (override !== undefined) return override;
  if (!env.openaiApiKey) return null;
  client ??= new OpenAiSpeech(env.openaiApiKey, env.openaiTranscribeModels);
  return client;
}

/** Tests: plug in a fake (or null to simulate "not configured"). */
export function setSpeechForTests(fake: SpeechToText | null | undefined) {
  override = fake;
}
