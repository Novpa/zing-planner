import { Router } from "express";
import * as donors from "../controllers/donors.controller";
import { requireAuth, requireFeature, requireRole } from "../middleware/auth";

export const donorsRoutes = Router();
// Weekly donor research is set up and reviewed by admins; the prospects table and notes are ordinary ones.
donorsRoutes.use(requireAuth, requireFeature("donors"), requireFeature("assistant"), requireRole("ADMIN"));

donorsRoutes.get("/", donors.overview);
donorsRoutes.post("/setup", donors.setup);
donorsRoutes.put("/", donors.update);
donorsRoutes.post("/run", donors.runNow);
donorsRoutes.post("/profile/draft", donors.draftProfile);
donorsRoutes.post("/profile/apply", donors.applyProfile);
donorsRoutes.get("/runs/:id", donors.run);
donorsRoutes.post("/runs/:id/approve", donors.approve);
donorsRoutes.post("/runs/:id/reject", donors.reject);
