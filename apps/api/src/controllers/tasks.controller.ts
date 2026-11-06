import type { RequestHandler } from "express";
import { createTaskSchema, listTasksQuerySchema, updateTaskSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as tasksService from "../services/tasks.service";

export const list: RequestHandler = async (req, res) => {
  const tasks = await tasksService.list(getAuth(req), parse(listTasksQuerySchema, req.query));
  res.json({ tasks });
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const task = await tasksService.getDetail(getAuth(req), id);
  res.json({ task });
};

export const create: RequestHandler = async (req, res) => {
  const task = await tasksService.create(getAuth(req), parse(createTaskSchema, req.body));
  res.status(201).json({ task });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const task = await tasksService.update(getAuth(req), id, parse(updateTaskSchema, req.body));
  res.json({ task });
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await tasksService.remove(getAuth(req), id);
  res.status(204).end();
};
