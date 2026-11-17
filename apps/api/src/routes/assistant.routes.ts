import { Router } from "express";
import * as assistant from "../controllers/assistant.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const assistantRoutes = Router();
assistantRoutes.use(requireAuth, requireFeature("assistant"));

assistantRoutes.get("/status", assistant.status);
assistantRoutes.post("/chat", assistant.chat);
