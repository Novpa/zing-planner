import express, { Router } from "express";
import * as platform from "../controllers/platform.controller";
import { requireAuth, requireSuperAdmin } from "../middleware/auth";
import { LOGO_MAX_BYTES } from "../services/platform.service";

/** The platform owner's companies console. Nothing here returns a company's own content. */
export const platformRoutes = Router();
platformRoutes.use(requireAuth, requireSuperAdmin);

platformRoutes.get("/companies", platform.list);
platformRoutes.post("/companies", platform.create);
platformRoutes.get("/companies/:id", platform.get);
platformRoutes.patch("/companies/:id", platform.update);
platformRoutes.put("/companies/:id/logo", express.raw({ type: "image/*", limit: LOGO_MAX_BYTES }), platform.setLogo);
platformRoutes.delete("/companies/:id/logo", platform.removeLogo);
platformRoutes.post("/companies/:id/admins", platform.inviteAdmin);
platformRoutes.post("/companies/:id/admins/:userId/resend", platform.resendInvite);
// Anyone in any company: emails them a link to choose a new password.
platformRoutes.post("/password-reset", platform.passwordReset);
