import express, { Router } from "express";
import { NOTE_IMAGE_MAX_BYTES } from "@orbit/shared";
import * as notes from "../controllers/notes.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const notesRoutes = Router();
notesRoutes.use(requireAuth, requireFeature("notes"));

// Visibility follows the note's space (enforced in the notes service). Live editing goes over Socket.IO.
notesRoutes.get("/", notes.list);
notesRoutes.post("/", notes.create);
notesRoutes.get("/:id", notes.get);
notesRoutes.patch("/:id", notes.update);
notesRoutes.post("/:id/archive", notes.archive);
notesRoutes.post("/:id/restore", notes.restore);
notesRoutes.delete("/:id", notes.remove);
notesRoutes.post("/:id/images", express.raw({ type: "image/*", limit: NOTE_IMAGE_MAX_BYTES }), notes.uploadImage);
notesRoutes.get("/:id/images/:file", notes.image);
notesRoutes.post("/:id/mentions", notes.mention);
notesRoutes.get("/:id/versions", notes.versions);
notesRoutes.get("/:id/versions/:versionId", notes.version);
notesRoutes.post("/:id/versions/:versionId/restore", notes.restoreVersion);
