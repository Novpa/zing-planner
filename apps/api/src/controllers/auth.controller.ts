import { signSocketToken } from "../lib/tokens";
import type { RequestHandler } from "express";
import { acceptInviteSchema, loginSchema } from "@orbit/shared";
import { parse } from "../lib/http";
import { clearSessionCookies, REFRESH_COOKIE, setSessionCookies } from "../lib/cookies";
import { getAuth } from "../middleware/auth";
import { toMeDTO, toPublicUser } from "../mappers/user.mapper";
import * as authService from "../services/auth.service";

export const login: RequestHandler = async (req, res) => {
  const { user, tokens } = await authService.login(parse(loginSchema, req.body));
  setSessionCookies(res, tokens);
  res.json({ user: toPublicUser(user) });
};

export const refresh: RequestHandler = async (req, res) => {
  try {
    const { user, tokens } = await authService.refresh(req.cookies?.[REFRESH_COOKIE]);
    setSessionCookies(res, tokens);
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    clearSessionCookies(res); // drop stale cookies (incl. the routing flag) so the web app stops treating us as signed in
    throw err;
  }
};

export const logout: RequestHandler = async (req, res) => {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  clearSessionCookies(res);
  res.status(204).end();
};

export const acceptInvite: RequestHandler = async (req, res) => {
  const { user, tokens } = await authService.acceptInvite(parse(acceptInviteSchema, req.body));
  setSessionCookies(res, tokens);
  res.json({ user: toPublicUser(user) });
};

export const socketToken: RequestHandler = (req, res) => {
  res.json({ token: signSocketToken(getAuth(req).sub) });
};

export const me: RequestHandler = async (req, res) => {
  const { user, company } = await authService.me(getAuth(req).sub);
  res.json({ user: toMeDTO(user, company) });
};
