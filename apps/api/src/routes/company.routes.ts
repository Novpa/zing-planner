import { Router } from "express";
import * as company from "../controllers/company.controller";
import { requireAuth } from "../middleware/auth";

export const companyRoutes = Router();
companyRoutes.use(requireAuth);

companyRoutes.get("/:id/logo/:file", company.logo);
