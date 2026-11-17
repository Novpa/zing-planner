import { Router } from "express";
import * as timeEntries from "../controllers/time-entries.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const timeEntriesRoutes = Router();
timeEntriesRoutes.use(requireAuth, requireFeature("time"));

// Timer
timeEntriesRoutes.get("/current", timeEntries.current);
timeEntriesRoutes.post("/start", timeEntries.start);
timeEntriesRoutes.post("/stop", timeEntries.stop);

// Calendar → time suggestions
timeEntriesRoutes.get("/suggestions", timeEntries.suggestions);
timeEntriesRoutes.post("/suggestions/:eventId/dismiss", timeEntries.dismissSuggestion);

// Entries (ownership enforced in the service)
timeEntriesRoutes.get("/", timeEntries.list);
timeEntriesRoutes.post("/", timeEntries.create);
timeEntriesRoutes.patch("/:id", timeEntries.update);
timeEntriesRoutes.delete("/:id", timeEntries.remove);
