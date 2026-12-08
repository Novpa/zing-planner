import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { ASSISTANT_AUDIO_MAX_BYTES, FEATURE_KEYS } from "@orbit/shared";
import { createOpenAiSpeech, setSpeechForTests, type SpeechToText } from "../src/lib/speech";
import { transcribeLimiter } from "../src/services/assistant.service";
import { app, createCompany, resetDb, signedIn } from "./helpers";

function fakeSpeech(text = "Tolong buatkan task follow up supplier besok jam 10"): SpeechToText & { calls: { size: number; mime: string }[] } {
  const calls: { size: number; mime: string }[] = [];
  return {
    calls,
    async transcribe(audio, mime) {
      calls.push({ size: audio.length, mime });
      return { text, model: "gpt-transcribe" };
    },
  };
}

const clip = Buffer.from("fake opus audio");
const send = (agent: Awaited<ReturnType<typeof signedIn>>["agent"], body: Buffer, type = "audio/webm;codecs=opus") =>
  agent.post("/api/v1/assistant/transcribe").set("Content-Type", type).send(body);

beforeEach(async () => {
  await resetDb();
  transcribeLimiter.reset();
});
afterEach(() => setSpeechForTests(undefined));

describe("assistant voice input", () => {
  it("turns a recording into text", async () => {
    const speech = fakeSpeech();
    setSpeechForTests(speech);
    const { agent } = await signedIn("u@x.io");
    const res = await send(agent, clip).expect(200);
    expect(res.body).toEqual({ text: "Tolong buatkan task follow up supplier besok jam 10" });
    expect(speech.calls).toEqual([{ size: clip.length, mime: "audio/webm" }]); // codec parameter dropped
  });

  it("needs sign-in, the assistant feature and an API key", async () => {
    setSpeechForTests(fakeSpeech());
    await request(app).post("/api/v1/assistant/transcribe").set("Content-Type", "audio/webm").send(clip).expect(401);

    await createCompany("noai", { features: FEATURE_KEYS.filter((f) => f !== "assistant") });
    await send((await signedIn("v@noai.io", "MEMBER", "noai")).agent, clip).expect(403);

    setSpeechForTests(null);
    await send((await signedIn("u@x.io")).agent, clip).expect(503);
  });

  it("rejects empty, oversized and unknown recordings", async () => {
    const speech = fakeSpeech();
    setSpeechForTests(speech);
    const { agent } = await signedIn("u@x.io");
    await send(agent, Buffer.alloc(0)).expect(400);
    await send(agent, Buffer.alloc(ASSISTANT_AUDIO_MAX_BYTES + 1)).expect(413);
    await send(agent, clip, "audio/x-unknown").expect(415);
    expect(speech.calls).toHaveLength(0);
  });

  it("limits how often one person can use it", async () => {
    setSpeechForTests(fakeSpeech());
    const { agent } = await signedIn("u@x.io");
    for (let i = 0; i < 30; i++) await send(agent, clip).expect(200);
    await send(agent, clip).expect(429);
  });

  it("sends OpenAI the audio as a named file with the mixed-language hint, falling back to the next model", async () => {
    const requests: { model: string; filename: string; type: string; prompt: string }[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const form = init.body as FormData;
      const file = form.get("file") as File;
      const model = String(form.get("model"));
      requests.push({ model, filename: file.name, type: file.type, prompt: String(form.get("prompt")) });
      if (model === "gpt-busy") return new Response(JSON.stringify({ error: { message: "busy" } }), { status: 500, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ text: "  check my calendar besok  " }), { headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    const speech = createOpenAiSpeech("sk-test", ["gpt-busy", "whisper-1"], fetchImpl);
    expect(await speech.transcribe(clip, "audio/mp4")).toEqual({ text: "check my calendar besok", model: "whisper-1" });
    expect(requests.map((r) => r.model)).toEqual(["gpt-busy", "whisper-1"]);
    expect(requests[1]).toMatchObject({ filename: "speech.mp4", type: "audio/mp4" });
    expect(requests[1].prompt).toMatch(/Tolong .* check my calendar/);
  });
});
