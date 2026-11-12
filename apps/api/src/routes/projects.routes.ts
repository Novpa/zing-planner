import { Router } from "express";
import * as projects from "../controllers/projects.controller";
import { requireAuth } from "../middleware/auth";

export const projectsRoutes = Router();
projectsRoutes.use(requireAuth);

// Shown as "Lists" in the app. Everyone can create and organize; private spaces are enforced in the service.
projectsRoutes.get("/", projects.list);
projectsRoutes.post("/", projects.create);
projectsRoutes.get("/:id", projects.get);
projectsRoutes.patch("/:id", projects.update);
