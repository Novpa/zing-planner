import type { RequestHandler } from "express";
import { z } from "zod";
import { pushSubscriptionSchema, snoozeSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as pushService from "../services/push.service";

const endpointSchema = z.object({ endpoint: z.string().url() });

export const status: RequestHandler = async (req, res) => {
  res.json(await pushService.status(getAuth(req)));
};

export const subscribe: RequestHandler = async (req, res) => {
  await pushService.subscribe(getAuth(req), parse(pushSubscriptionSchema, req.body));
  res.status(204).end();
};

export const unsubscribe: RequestHandler = async (req, res) => {
  await pushService.unsubscribe(getAuth(req), parse(endpointSchema, req.body).endpoint);
  res.status(204).end();
};

export const removeDevice: RequestHandler = async (req, res) => {
  await pushService.removeDevice(getAuth(req), parse(idParams, req.params).id);
  res.status(204).end();
};

export const test: RequestHandler = async (req, res) => {
  res.json(await pushService.sendTest(getAuth(req)));
};

export const snooze: RequestHandler = async (req, res) => {
  res.json(await pushService.snooze(getAuth(req), parse(snoozeSchema, req.body)));
};
