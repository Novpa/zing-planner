import type { RequestHandler } from "express";
import { createPlannerSchema, createSpaceEventSchema, listSpaceEventsQuerySchema, updatePlannerSchema, updateSpaceEventSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as planners from "../services/planners.service";

const id = (req: Parameters<RequestHandler>[0]) => parse(idParams, req.params).id;

export const list: RequestHandler = async (req, res) => {
  res.json({ planners: await planners.listPlanners(getAuth(req)) });
};

export const get: RequestHandler = async (req, res) => {
  res.json({ planner: await planners.getPlanner(getAuth(req), id(req)) });
};

export const create: RequestHandler = async (req, res) => {
  res.status(201).json({ planner: await planners.createPlanner(getAuth(req), parse(createPlannerSchema, req.body)) });
};

export const update: RequestHandler = async (req, res) => {
  res.json({ planner: await planners.updatePlanner(getAuth(req), id(req), parse(updatePlannerSchema, req.body)) });
};

export const remove: RequestHandler = async (req, res) => {
  await planners.deletePlanner(getAuth(req), id(req));
  res.status(204).end();
};

export const listEvents: RequestHandler = async (req, res) => {
  res.json(await planners.listSpaceEvents(getAuth(req), parse(listSpaceEventsQuerySchema, req.query)));
};

export const createEvent: RequestHandler = async (req, res) => {
  res.status(201).json({ event: await planners.createSpaceEvent(getAuth(req), parse(createSpaceEventSchema, req.body)) });
};

export const updateEvent: RequestHandler = async (req, res) => {
  res.json({ event: await planners.updateSpaceEvent(getAuth(req), id(req), parse(updateSpaceEventSchema, req.body)) });
};

export const removeEvent: RequestHandler = async (req, res) => {
  await planners.deleteSpaceEvent(getAuth(req), id(req));
  res.status(204).end();
};
