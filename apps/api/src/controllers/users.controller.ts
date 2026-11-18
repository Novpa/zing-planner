import type { RequestHandler } from "express";
import { z } from "zod";
import { inviteUserSchema, roleSchema, updateProfileSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import { toMeDTO, toPublicUser } from "../mappers/user.mapper";
import * as usersService from "../services/users.service";
import { activeCompany } from "../services/companies.service";

export const list: RequestHandler = async (_req, res) => {
  const users = await usersService.listActive();
  res.json({ users: users.map(toPublicUser) });
};

export const updateMe: RequestHandler = async (req, res) => {
  const auth = getAuth(req);
  const user = await usersService.updateProfile(auth.sub, parse(updateProfileSchema, req.body));
  res.json({ user: toMeDTO(user, await activeCompany(auth.companyId)) });
};

export const invite: RequestHandler = async (req, res) => {
  const { user, inviteUrl } = await usersService.invite(getAuth(req).sub, parse(inviteUserSchema, req.body));
  res.status(201).json({ user: toPublicUser(user), inviteUrl });
};

export const changeRole: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const { role } = parse(z.object({ role: roleSchema }), req.body);
  const user = await usersService.changeRole(getAuth(req).sub, id, role);
  res.json({ user: toPublicUser(user) });
};

export const deactivated: RequestHandler = async (_req, res) => {
  res.json({ users: (await usersService.listDeactivated()).map(toPublicUser) });
};

export const reactivate: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ user: toPublicUser(await usersService.reactivate(id)) });
};

export const deactivate: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await usersService.deactivate(getAuth(req).sub, id);
  res.status(204).end();
};
