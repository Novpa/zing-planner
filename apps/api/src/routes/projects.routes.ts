import { Router } from "express";
import * as projects from "../controllers/projects.controller";
import { requireAuth, requireRole } from "../middleware/auth";

export const projectsRoutes = Router();
projectsRoutes.use(requireAuth);

projectsRoutes.get("/", projects.list);
projectsRoutes.post("/", requireRole("ADMIN", "MANAGER"), projects.create);
projectsRoutes.patch("/:id", requireRole("ADMIN", "MANAGER"), projects.update);
