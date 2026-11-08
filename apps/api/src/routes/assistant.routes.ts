import { Router } from "express";
import * as assistant from "../controllers/assistant.controller";
import { requireAuth } from "../middleware/auth";

export const assistantRoutes = Router();
assistantRoutes.use(requireAuth);

assistantRoutes.get("/status", assistant.status);
assistantRoutes.post("/chat", assistant.chat);
