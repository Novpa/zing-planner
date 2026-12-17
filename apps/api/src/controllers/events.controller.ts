import type { RequestHandler } from "express";
import { createEventSchema, deleteEventQuerySchema, listEventsQuerySchema, updateEventSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as eventsService from "../services/events.service";

export const list: RequestHandler = async (req, res) => {
  const events = await eventsService.list(getAuth(req), parse(listEventsQuerySchema, req.query));
  res.json({ events });
};

export const create: RequestHandler = async (req, res) => {
  const event = await eventsService.create(getAuth(req), parse(createEventSchema, req.body));
  res.status(201).json({ event });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const event = await eventsService.update(getAuth(req), id, parse(updateEventSchema, req.body));
  res.json({ event });
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await eventsService.remove(getAuth(req), id, parse(deleteEventQuerySchema, req.query).scope);
  res.status(204).end();
};
