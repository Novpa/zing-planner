import { Router } from "express";
import * as tasks from "../controllers/tasks.controller";
import { requireAuth } from "../middleware/auth";

export const tasksRoutes = Router();
tasksRoutes.use(requireAuth);

// Per-task permissions (visibility, delete rights) are enforced in the tasks service.
tasksRoutes.get("/", tasks.list);
tasksRoutes.get("/:id", tasks.get);
tasksRoutes.post("/", tasks.create);
tasksRoutes.patch("/:id", tasks.update);
tasksRoutes.delete("/:id", tasks.remove);
