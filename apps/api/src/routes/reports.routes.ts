import { Router } from "express";
import * as reports from "../controllers/reports.controller";
import { requireAuth } from "../middleware/auth";

export const reportsRoutes = Router();
reportsRoutes.use(requireAuth);

// scope=team is limited to managers/admins in the reports service.
reportsRoutes.get("/summary", reports.summary);
reportsRoutes.get("/time-entries.csv", reports.timeEntriesCsv);
