import express, { Router } from "express";
import { ASSISTANT_AUDIO_MAX_BYTES } from "@orbit/shared";
import * as assistant from "../controllers/assistant.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const assistantRoutes = Router();
assistantRoutes.use(requireAuth, requireFeature("assistant"));

assistantRoutes.get("/status", assistant.status);
assistantRoutes.post("/chat", assistant.chat);
// Parser limit above the real one, so an oversized clip gets the service's friendly 413.
assistantRoutes.post("/transcribe", express.raw({ type: "audio/*", limit: ASSISTANT_AUDIO_MAX_BYTES * 2 }), assistant.transcribe);
