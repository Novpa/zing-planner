import type { RequestHandler } from "express";
import { z } from "zod";
import { createNoteSchema, listNotesQuerySchema, noteMentionSchema, updateNoteSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as notesService from "../services/notes.service";

export const list: RequestHandler = async (req, res) => {
  res.json({
    notes: await notesService.listNotes(getAuth(req), parse(listNotesQuerySchema, req.query)),
  });
};

export const create: RequestHandler = async (req, res) => {
  res.status(201).json({
    note: await notesService.createNote(getAuth(req), parse(createNoteSchema, req.body)),
  });
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ note: await notesService.getNote(getAuth(req), id) });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({
    note: await notesService.updateNote(getAuth(req), id, parse(updateNoteSchema, req.body)),
  });
};

export const archive: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await notesService.archiveNote(getAuth(req), id);
  res.status(204).end();
};

export const restore: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ note: await notesService.restoreNote(getAuth(req), id) });
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await notesService.deleteNote(getAuth(req), id);
  res.status(204).end();
};

export const uploadImage: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  res.status(201).json(await notesService.uploadImage(getAuth(req), id, req.headers["content-type"]?.split(";")[0], body));
};

export const image: RequestHandler = async (req, res) => {
  const { id, file } = parse(z.object({ id: z.string().min(1), file: z.string().min(1) }), req.params);
  const found = await notesService.imageFile(getAuth(req), id, file);
  // Files never change once uploaded (random names).
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.type(found.mime).sendFile(found.path, (err) => err && !res.headersSent && res.status(404).end());
};

export const mention: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await notesService.mention(getAuth(req), id, parse(noteMentionSchema, req.body).userId);
  res.status(204).end();
};
