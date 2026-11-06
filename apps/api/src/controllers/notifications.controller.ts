import type { RequestHandler } from "express";
import { z } from "zod";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as notificationsService from "../services/notifications.service";

const listQuery = z.object({
  unread: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const list: RequestHandler = async (req, res) => {
  const { unread, limit } = parse(listQuery, req.query);
  const auth = getAuth(req);
  const [notifications, unreadCount] = await Promise.all([
    notificationsService.list(auth, { unreadOnly: unread === "true", limit }),
    notificationsService.unreadCount(auth),
  ]);
  res.json({ notifications, unreadCount });
};

export const unreadCount: RequestHandler = async (req, res) => {
  res.json({ unreadCount: await notificationsService.unreadCount(getAuth(req)) });
};

export const markRead: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await notificationsService.markRead(getAuth(req), id);
  res.status(204).end();
};

export const markAllRead: RequestHandler = async (req, res) => {
  await notificationsService.markAllRead(getAuth(req));
  res.status(204).end();
};
