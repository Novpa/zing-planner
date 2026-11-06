import { Router } from "express";
import * as events from "../controllers/events.controller";
import { requireAuth } from "../middleware/auth";

export const eventsRoutes = Router();
eventsRoutes.use(requireAuth);

// Ownership (edit own only) and team-view rights are enforced in the events service.
eventsRoutes.get("/", events.list);
eventsRoutes.post("/", events.create);
eventsRoutes.patch("/:id", events.update);
eventsRoutes.delete("/:id", events.remove);
