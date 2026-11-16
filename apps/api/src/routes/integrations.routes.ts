import { Router } from "express";
import * as integrations from "../controllers/integrations.controller";
import { requireAuth } from "../middleware/auth";

export const integrationsRoutes = Router();

// Called by Google, not the browser's API client: authenticated by signed state / channel token instead.
integrationsRoutes.get("/google/callback", integrations.googleCallback);
integrationsRoutes.post("/google/webhook", integrations.googleWebhook);

integrationsRoutes.get("/", requireAuth, integrations.status);
integrationsRoutes.get("/google/connect", requireAuth, integrations.googleConnect);
integrationsRoutes.post("/google/sync", requireAuth, integrations.googleSync);
integrationsRoutes.delete("/google", requireAuth, integrations.googleDisconnect);
integrationsRoutes.post("/google/drive", requireAuth, integrations.googleDrive);
integrationsRoutes.post("/google/drive/sync", requireAuth, integrations.googleDriveSync);
