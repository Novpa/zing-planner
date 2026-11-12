import { Router } from "express";
import * as spaces from "../controllers/spaces.controller";
import { requireAuth } from "../middleware/auth";

export const spacesRoutes = Router();
spacesRoutes.use(requireAuth);

// Private-space visibility is enforced in the spaces service.
spacesRoutes.get("/", spaces.tree);
spacesRoutes.post("/", spaces.create);
spacesRoutes.patch("/:id", spaces.update);
spacesRoutes.delete("/:id", spaces.remove);

export const foldersRoutes = Router();
foldersRoutes.use(requireAuth);

foldersRoutes.post("/", spaces.createFolder);
foldersRoutes.patch("/:id", spaces.updateFolder);
foldersRoutes.delete("/:id", spaces.removeFolder);
