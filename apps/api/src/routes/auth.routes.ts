import { Router } from "express";
import * as auth from "../controllers/auth.controller";
import { requireAuth } from "../middleware/auth";

export const authRoutes = Router();

authRoutes.post("/login", auth.login);
authRoutes.post("/refresh", auth.refresh);
authRoutes.post("/logout", auth.logout);
authRoutes.post("/accept-invite", auth.acceptInvite);
authRoutes.get("/me", requireAuth, auth.me);
authRoutes.get("/socket-token", requireAuth, auth.socketToken);
