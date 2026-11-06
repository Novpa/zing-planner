import type { RequestHandler } from "express";
import { createProjectSchema, updateProjectSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import * as projectsService from "../services/projects.service";

export const list: RequestHandler = async (req, res) => {
  const projects = await projectsService.list({ includeArchived: req.query.archived === "1" });
  res.json({ projects });
};

export const create: RequestHandler = async (req, res) => {
  const project = await projectsService.create(parse(createProjectSchema, req.body));
  res.status(201).json({ project });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const project = await projectsService.update(id, parse(updateProjectSchema, req.body));
  res.json({ project });
};
