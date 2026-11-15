import { Router } from "express";
import { assistantRoutes } from "./assistant.routes";
import { authRoutes } from "./auth.routes";
import { callsRoutes } from "./calls.routes";
import { chatRoutes } from "./chat.routes";
import { eventsRoutes } from "./events.routes";
import { integrationsRoutes } from "./integrations.routes";
import { notesRoutes } from "./notes.routes";
import { notificationsRoutes } from "./notifications.routes";
import { projectsRoutes } from "./projects.routes";
import { pushRoutes } from "./push.routes";
import { reportsRoutes } from "./reports.routes";
import { foldersRoutes, spacesRoutes } from "./spaces.routes";
import { tasksRoutes } from "./tasks.routes";
import { timeEntriesRoutes } from "./time-entries.routes";
import { usersRoutes } from "./users.routes";

/** Every API route, mounted at /api/v1. */
export const apiRoutes = Router();

apiRoutes.use("/auth", authRoutes);
apiRoutes.use("/users", usersRoutes);
apiRoutes.use("/spaces", spacesRoutes);
apiRoutes.use("/folders", foldersRoutes);
apiRoutes.use("/projects", projectsRoutes);
apiRoutes.use("/notes", notesRoutes);
apiRoutes.use("/tasks", tasksRoutes);
apiRoutes.use("/events", eventsRoutes);
apiRoutes.use("/time-entries", timeEntriesRoutes);
apiRoutes.use("/notifications", notificationsRoutes);
apiRoutes.use("/reports", reportsRoutes);
apiRoutes.use("/chat", chatRoutes);
apiRoutes.use("/assistant", assistantRoutes);
apiRoutes.use("/integrations", integrationsRoutes);
apiRoutes.use("/calls", callsRoutes);
apiRoutes.use("/push", pushRoutes);
