import { Router } from "express";
import * as reports from "../controllers/reports.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const reportsRoutes = Router();
reportsRoutes.use(requireAuth, requireFeature("reports"));

// scope=team is limited to managers/admins in the reports service.
reportsRoutes.get("/summary", reports.summary);
reportsRoutes.get("/time-entries.csv", reports.timeEntriesCsv);
