import { Router } from "express";
import * as users from "../controllers/users.controller";
import { requireAuth, requireRole } from "../middleware/auth";

export const usersRoutes = Router();
usersRoutes.use(requireAuth);

usersRoutes.get("/", users.list); // everyone: needed for assigning tasks
usersRoutes.patch("/me", users.updateMe);
usersRoutes.post("/invite", requireRole("ADMIN"), users.invite);
usersRoutes.patch("/:id/role", requireRole("ADMIN"), users.changeRole);
usersRoutes.delete("/:id", requireRole("ADMIN"), users.deactivate);
usersRoutes.get("/deactivated", requireRole("ADMIN"), users.deactivated);
usersRoutes.post("/:id/reactivate", requireRole("ADMIN"), users.reactivate);
