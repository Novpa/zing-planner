import type { RequestHandler } from "express";
import { approveProposalSchema, donorSettingsSchema, donorSetupSchema, profileApplySchema, profileDraftSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as donors from "../services/donor-research.service";

export const overview: RequestHandler = async (req, res) => {
  res.json(await donors.overview(getAuth(req)));
};

export const setup: RequestHandler = async (req, res) => {
  res.status(201).json(await donors.setup(getAuth(req), parse(donorSetupSchema, req.body).spaceId));
};

export const update: RequestHandler = async (req, res) => {
  res.json(await donors.updateSettings(getAuth(req), parse(donorSettingsSchema, req.body)));
};

export const runNow: RequestHandler = async (req, res) => {
  await donors.runNow(getAuth(req));
  res.status(202).end();
};

export const run: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ run: await donors.getRun(getAuth(req), id) });
};

export const approve: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ run: await donors.approve(getAuth(req), id, parse(approveProposalSchema, req.body ?? {}).markdown) });
};

export const reject: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ run: await donors.reject(getAuth(req), id) });
};

export const draftProfile: RequestHandler = async (req, res) => {
  res.json(await donors.draftProfile(getAuth(req), parse(profileDraftSchema, req.body).noteIds));
};

export const applyProfile: RequestHandler = async (req, res) => {
  res.json(await donors.applyProfile(getAuth(req), parse(profileApplySchema, req.body).markdown));
};
