import type { RequestHandler } from "express";
import { z } from "zod";
import {
  createColumnSchema,
  createMergeSchema,
  createRowsSchema,
  createTableSchema,
  createViewSchema,
  deleteRowsSchema,
  historyQuerySchema,
  searchTablesQuerySchema,
  setMergeValueSchema,
  startUploadSchema,
  updateColumnSchema,
  updateRowSchema,
  updateTableSchema,
  updateViewSchema,
} from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as tables from "../services/tables.service";
import * as history from "../services/table-history.service";
import * as files from "../services/table-files.service";
import { DOWNLOAD_LINK_SECONDS } from "../lib/storage";

const id = (req: Parameters<RequestHandler>[0]) => parse(idParams, req.params).id;

export const get: RequestHandler = async (req, res) => {
  res.json({ table: await tables.getTable(getAuth(req), id(req)) });
};

export const create: RequestHandler = async (req, res) => {
  res.status(201).json({ table: await tables.createTable(getAuth(req), parse(createTableSchema, req.body)) });
};

export const update: RequestHandler = async (req, res) => {
  res.json({ table: await tables.updateTable(getAuth(req), id(req), parse(updateTableSchema, req.body)) });
};

export const archive: RequestHandler = async (req, res) => {
  await tables.archiveTable(getAuth(req), id(req));
  res.status(204).end();
};

export const restore: RequestHandler = async (req, res) => {
  res.json({ table: await tables.restoreTable(getAuth(req), id(req)) });
};

export const remove: RequestHandler = async (req, res) => {
  await tables.deleteTable(getAuth(req), id(req));
  res.status(204).end();
};

export const archived: RequestHandler = async (req, res) => {
  const { spaceId } = parse(z.object({ spaceId: z.string().min(1).optional() }), req.query);
  res.json({ tables: await tables.listArchived(getAuth(req), spaceId) });
};

export const search: RequestHandler = async (req, res) => {
  const { q, limit } = parse(searchTablesQuerySchema, req.query);
  res.json({ hits: await tables.search(getAuth(req), q, limit) });
};

export const createColumn: RequestHandler = async (req, res) => {
  res.status(201).json({ column: await tables.createColumn(getAuth(req), id(req), parse(createColumnSchema, req.body)) });
};

export const updateColumn: RequestHandler = async (req, res) => {
  res.json(await tables.updateColumn(getAuth(req), id(req), parse(updateColumnSchema, req.body)));
};

export const deleteColumn: RequestHandler = async (req, res) => {
  await tables.deleteColumn(getAuth(req), id(req));
  res.status(204).end();
};

export const createRows: RequestHandler = async (req, res) => {
  res.status(201).json({ rows: await tables.createRows(getAuth(req), id(req), parse(createRowsSchema, req.body)) });
};

export const updateRow: RequestHandler = async (req, res) => {
  res.json({ row: await tables.updateRow(getAuth(req), id(req), parse(updateRowSchema, req.body)) });
};

export const deleteRows: RequestHandler = async (req, res) => {
  res.json({ deleted: await tables.deleteRows(getAuth(req), id(req), parse(deleteRowsSchema, req.body).ids) });
};

export const createView: RequestHandler = async (req, res) => {
  res.status(201).json({ view: await tables.createView(getAuth(req), id(req), parse(createViewSchema, req.body)) });
};

export const updateView: RequestHandler = async (req, res) => {
  res.json({ view: await tables.updateView(getAuth(req), id(req), parse(updateViewSchema, req.body)) });
};

export const deleteView: RequestHandler = async (req, res) => {
  await tables.deleteView(getAuth(req), id(req));
  res.status(204).end();
};

export const listHistory: RequestHandler = async (req, res) => {
  res.json(await history.list(getAuth(req), id(req), parse(historyQuerySchema, req.query)));
};

export const restoreChange: RequestHandler = async (req, res) => {
  res.json(await history.restore(getAuth(req), id(req)));
};

export const startUpload: RequestHandler = async (req, res) => {
  res.status(201).json(await files.startUpload(getAuth(req), id(req), parse(startUploadSchema, req.body)));
};

export const completeUpload: RequestHandler = async (req, res) => {
  res.json({ file: await files.completeUpload(getAuth(req), id(req)) });
};

/** Redirects to a short-lived storage link, so <img src> and plain links work with the sign-in cookie. */
export const openFile: RequestHandler = async (req, res) => {
  const url = await files.openUrl(getAuth(req), id(req), req.query.download === "1");
  // The browser may reuse the redirect while the link is still valid (thumbnails don't re-ask every render).
  res.set("Cache-Control", `private, max-age=${Math.floor(DOWNLOAD_LINK_SECONDS / 2)}`);
  res.redirect(302, url);
};

// ---------- Merged cells

const mergeParams = z.object({ id: z.string().min(1), mergeId: z.string().min(1) });

export const merge: RequestHandler = async (req, res) => {
  res.status(201).json(await tables.mergeCells(getAuth(req), id(req), parse(createMergeSchema, req.body)));
};

export const unmerge: RequestHandler = async (req, res) => {
  const p = parse(mergeParams, req.params);
  res.json({ merges: await tables.unmergeCells(getAuth(req), p.id, p.mergeId) });
};

export const setMergeValue: RequestHandler = async (req, res) => {
  const p = parse(mergeParams, req.params);
  res.json({ rows: await tables.setMergeValue(getAuth(req), p.id, p.mergeId, parse(setMergeValueSchema, req.body).value) });
};

export const readImport: RequestHandler = async (req, res) => {
  res.json({ sheets: await tables.readImportFile(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)) });
};
