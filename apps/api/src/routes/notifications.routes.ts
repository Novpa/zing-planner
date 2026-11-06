import { Router } from "express";
import * as notifications from "../controllers/notifications.controller";
import { requireAuth } from "../middleware/auth";

export const notificationsRoutes = Router();
notificationsRoutes.use(requireAuth);

notificationsRoutes.get("/", notifications.list);
notificationsRoutes.get("/unread-count", notifications.unreadCount);
notificationsRoutes.post("/read-all", notifications.markAllRead);
notificationsRoutes.post("/:id/read", notifications.markRead);
