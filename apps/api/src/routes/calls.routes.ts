import express, { Router } from "express";
import * as calls from "../controllers/calls.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const callsRoutes = Router();
callsRoutes.use(requireAuth, requireFeature("calls"));

// Who may see/join a call (DM privacy) is enforced in the calls service.
callsRoutes.get("/status", calls.status);
callsRoutes.get("/", calls.list);
callsRoutes.post("/", calls.start);
callsRoutes.get("/:id", calls.get);
callsRoutes.post("/:id/join", calls.join);
callsRoutes.post("/:id/heartbeat", calls.heartbeat);
callsRoutes.post("/:id/leave", calls.leave);
callsRoutes.post("/:id/recordings", calls.startRecording);
// Recordings are uploaded as raw pieces of ~5s each.
callsRoutes.put("/recordings/:id/chunks/:seq", express.raw({ type: "*/*", limit: "25mb" }), calls.uploadChunk);
callsRoutes.post("/recordings/:id/complete", calls.completeRecording);
callsRoutes.get("/recordings/:id/file", calls.recordingFile);
callsRoutes.delete("/recordings/:id", calls.deleteRecording);
