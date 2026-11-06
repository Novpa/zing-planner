import type { RequestHandler } from "express";
import { z } from "zod";
import { createTimeEntrySchema, listTimeEntriesQuerySchema, startTimerSchema, updateTimeEntrySchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as timeEntriesService from "../services/time-entries.service";

export const current: RequestHandler = async (req, res) => {
  res.json({ entry: await timeEntriesService.getCurrent(getAuth(req)) });
};

export const start: RequestHandler = async (req, res) => {
  const entry = await timeEntriesService.start(getAuth(req), parse(startTimerSchema, req.body ?? {}));
  res.status(201).json({ entry });
};

export const stop: RequestHandler = async (req, res) => {
  res.json({ entry: await timeEntriesService.stop(getAuth(req)) });
};

export const list: RequestHandler = async (req, res) => {
  const entries = await timeEntriesService.list(getAuth(req), parse(listTimeEntriesQuerySchema, req.query));
  res.json({ entries });
};

export const create: RequestHandler = async (req, res) => {
  const entry = await timeEntriesService.create(getAuth(req), parse(createTimeEntrySchema, req.body));
  res.status(201).json({ entry });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const entry = await timeEntriesService.update(getAuth(req), id, parse(updateTimeEntrySchema, req.body));
  res.json({ entry });
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await timeEntriesService.remove(getAuth(req), id);
  res.status(204).end();
};

export const suggestions: RequestHandler = async (req, res) => {
  res.json({ suggestions: await timeEntriesService.suggestions(getAuth(req)) });
};

export const dismissSuggestion: RequestHandler = async (req, res) => {
  const { eventId } = parse(z.object({ eventId: z.string().min(1) }), req.params);
  await timeEntriesService.dismissSuggestion(getAuth(req), eventId);
  res.status(204).end();
};
