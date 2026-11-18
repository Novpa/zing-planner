import type { RequestHandler } from "express";
import { z } from "zod";
import { createCompanySchema, inviteCompanyAdminSchema, updateCompanySchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as platform from "../services/platform.service";

export const list: RequestHandler = async (_req, res) => {
  res.json({ companies: await platform.listCompanies() });
};

export const get: RequestHandler = async (req, res) => {
  res.json(await platform.getCompany(parse(idParams, req.params).id));
};

export const create: RequestHandler = async (req, res) => {
  res.status(201).json({ company: await platform.createCompany(parse(createCompanySchema, req.body)) });
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ company: await platform.updateCompany(getAuth(req).companyId, id, parse(updateCompanySchema, req.body)) });
};

export const setLogo: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  res.json({ company: await platform.setLogo(id, req.headers["content-type"]?.split(";")[0], body) });
};

export const removeLogo: RequestHandler = async (req, res) => {
  res.json({ company: await platform.removeLogo(parse(idParams, req.params).id) });
};

export const inviteAdmin: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.status(201).json(await platform.inviteAdmin(getAuth(req).sub, id, parse(inviteCompanyAdminSchema, req.body)));
};

export const passwordReset: RequestHandler = async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().email() }), req.body);
  res.json(await platform.sendPasswordReset(getAuth(req).sub, email));
};

export const resendInvite: RequestHandler = async (req, res) => {
  const { id, userId } = parse(z.object({ id: z.string().min(1), userId: z.string().min(1) }), req.params);
  res.json(await platform.resendAdminInvite(getAuth(req).sub, id, userId));
};
