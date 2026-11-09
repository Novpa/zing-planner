import type { RequestHandler } from "express";
import { z } from "zod";
import { completeRecordingSchema, listCallsQuerySchema, startCallSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as callsService from "../services/calls.service";

const chunkParams = z.object({ id: z.string().min(1), seq: z.coerce.number().int().min(0) });
const startRecordingSchema = z.object({ mimeType: z.string().min(1).max(100) });

export const status: RequestHandler = (_req, res) => {
  res.json({ enabled: callsService.callsEnabled() });
};

export const list: RequestHandler = async (req, res) => {
  res.json({ calls: await callsService.listCalls(getAuth(req), parse(listCallsQuerySchema, req.query)) });
};

export const start: RequestHandler = async (req, res) => {
  const { call, created } = await callsService.startCall(getAuth(req), parse(startCallSchema, req.body));
  res.status(created ? 201 : 200).json({ call });
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ call: await callsService.getCall(getAuth(req), id) });
};

export const join: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json(await callsService.joinCall(getAuth(req), id));
};

export const heartbeat: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await callsService.heartbeat(getAuth(req), id);
  res.status(204).end();
};

export const leave: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await callsService.leaveCall(getAuth(req), id);
  res.status(204).end();
};

export const startRecording: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const { mimeType } = parse(startRecordingSchema, req.body);
  res.status(201).json({ recording: await callsService.startRecording(getAuth(req), id, mimeType) });
};

export const uploadChunk: RequestHandler = async (req, res) => {
  const { id, seq } = parse(chunkParams, req.params);
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  res.json(await callsService.appendChunk(getAuth(req), id, seq, body));
};

export const completeRecording: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const { durationSec } = parse(completeRecordingSchema, req.body);
  res.json({ recording: await callsService.completeRecording(getAuth(req), id, durationSec) });
};

/** Streams the file; sendFile handles Range requests so the player can seek. */
export const recordingFile: RequestHandler = async (req, res, next) => {
  const { id } = parse(idParams, req.params);
  const file = await callsService.recordingFile(getAuth(req), id);
  const disposition = req.query.download === "1" ? "attachment" : "inline";
  res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.sendFile(file.path, { headers: { "Content-Type": file.mimeType, "Cache-Control": "private, no-store" } }, (err) => {
    if (err && !res.headersSent) next(err);
  });
};

export const deleteRecording: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await callsService.deleteRecording(getAuth(req), id);
  res.status(204).end();
};
