import { Router } from "express";
import * as planners from "../controllers/planners.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const plannersRoutes = Router();
plannersRoutes.use(requireAuth, requireFeature("templates"));

// Planners are made from a template; their calendars belong to spaces, so visibility follows the spaces.
plannersRoutes.get("/", planners.list);
plannersRoutes.post("/", planners.create);
plannersRoutes.get("/events", planners.listEvents);
plannersRoutes.post("/events", planners.createEvent);
plannersRoutes.patch("/events/:id", planners.updateEvent);
plannersRoutes.delete("/events/:id", planners.removeEvent);
plannersRoutes.get("/:id", planners.get);
plannersRoutes.patch("/:id", planners.update);
plannersRoutes.delete("/:id", planners.remove);
