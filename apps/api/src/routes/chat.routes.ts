import { Router } from "express";
import * as chat from "../controllers/chat.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const chatRoutes = Router();
chatRoutes.use(requireAuth, requireFeature("chat"));

// Membership and DM privacy are enforced in the chat service.
chatRoutes.get("/channels", chat.listChannels);
chatRoutes.get("/channels/browse", chat.browseChannels);
chatRoutes.post("/channels", chat.createChannel);
chatRoutes.get("/channels/:id", chat.getChannel);
chatRoutes.post("/channels/:id/join", chat.join);
chatRoutes.post("/channels/:id/leave", chat.leave);
chatRoutes.post("/channels/:id/read", chat.markRead);
chatRoutes.get("/channels/:id/messages", chat.listMessages);
chatRoutes.post("/channels/:id/messages", chat.sendMessage);
chatRoutes.patch("/messages/:id", chat.editMessage);
chatRoutes.delete("/messages/:id", chat.deleteMessage);
chatRoutes.post("/dm", chat.openDm);
chatRoutes.get("/presence", chat.presence);
