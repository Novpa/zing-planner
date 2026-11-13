import { Router } from "express";
import * as push from "../controllers/push.controller";
import { requireAuth } from "../middleware/auth";

export const pushRoutes = Router();
pushRoutes.use(requireAuth);

pushRoutes.get("/", push.status);
pushRoutes.post("/subscriptions", push.subscribe);
pushRoutes.post("/subscriptions/remove", push.unsubscribe);
pushRoutes.delete("/devices/:id", push.removeDevice);
pushRoutes.post("/test", push.test);
// "Snooze" button on a reminder notification (called by the service worker).
pushRoutes.post("/snooze", push.snooze);
