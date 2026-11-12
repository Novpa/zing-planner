import type { RequestHandler } from "express";
import { createFolderSchema, createSpaceSchema, updateFolderSchema, updateSpaceSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as spacesService from "../services/spaces.service";

export const tree: RequestHandler = async (req, res) => {
  res.json({ spaces: await spacesService.tree(getAuth(req)) });
};

export const create: RequestHandler = async (req, res) => {
  const id = await spacesService.createSpace(getAuth(req), parse(createSpaceSchema, req.body));
  res.status(201).json({ id });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await spacesService.updateSpace(getAuth(req), id, parse(updateSpaceSchema, req.body));
  res.status(204).end();
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await spacesService.deleteSpace(getAuth(req), id);
  res.status(204).end();
};

export const createFolder: RequestHandler = async (req, res) => {
  res.status(201).json({ folder: await spacesService.createFolder(getAuth(req), parse(createFolderSchema, req.body)) });
};

export const updateFolder: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await spacesService.updateFolder(getAuth(req), id, parse(updateFolderSchema, req.body));
  res.status(204).end();
};

export const removeFolder: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await spacesService.deleteFolder(getAuth(req), id);
  res.status(204).end();
};
