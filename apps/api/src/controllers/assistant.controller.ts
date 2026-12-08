import type { RequestHandler } from "express";
import { assistantChatSchema, type AssistantStreamEvent } from "@orbit/shared";
import { z } from "zod";
import { parse } from "../lib/http";
import { LlmUnavailableError } from "../lib/llm";
import { getAuth } from "../middleware/auth";
import * as assistantService from "../services/assistant.service";

export const status: RequestHandler = async (req, res) => {
  res.json(await assistantService.status(getAuth(req)));
};

/** Streams the answer as Server-Sent Events (one JSON AssistantStreamEvent per `data:` line). */
export const chat: RequestHandler = async (req, res) => {
  const input = parse(assistantChatSchema, req.body);
  const auth = getAuth(req);
  await assistantService.assertCanChat(auth); // 503 / 429 as normal JSON, before streaming starts

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // don't let proxies hold the stream back
  });
  res.flushHeaders();

  const controller = new AbortController();
  res.on("close", () => controller.abort()); // user closed the panel or pressed stop
  const send = (event: AssistantStreamEvent) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    await assistantService.chat(auth, input, send, controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) {
      if (!(err instanceof LlmUnavailableError)) console.error("[assistant]", err);
      send({ type: "error", message: err instanceof LlmUnavailableError ? err.message : "Something went wrong. Please try again." });
    }
  } finally {
    res.end();
  }
};

export const transcribe: RequestHandler = async (req, res) => {
  const audio = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const controller = new AbortController();
  res.on("close", () => res.writableFinished || controller.abort()); // the user cancelled
  const { seconds } = parse(z.object({ seconds: z.coerce.number().positive().optional() }), req.query);
  res.json(await assistantService.transcribe(getAuth(req), req.headers["content-type"]?.split(";")[0].trim(), audio, seconds, controller.signal));
};
