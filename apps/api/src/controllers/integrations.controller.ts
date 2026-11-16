import type { RequestHandler } from "express";
import { z } from "zod";
import { env } from "../lib/env";
import { parse } from "../lib/http";
import { ACCESS_COOKIE } from "../lib/cookies";
import { verifyAccess } from "../lib/tokens";
import { getAuth } from "../middleware/auth";
import * as googleService from "../services/google-calendar.service";

export const status: RequestHandler = async (req, res) => {
  res.json(await googleService.status(getAuth(req)));
};

export const googleConnect: RequestHandler = async (req, res) => {
  res.json({ url: await googleService.connectUrl(getAuth(req)) });
};

const callbackQuery = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() });

/** Google's redirect target. Not behind requireAuth: the signed `state` identifies the user. */
export const googleCallback: RequestHandler = async (req, res) => {
  let sessionUserId: string | undefined;
  try {
    const token = req.cookies?.[ACCESS_COOKIE];
    if (token) sessionUserId = verifyAccess(token).sub;
  } catch {
    /* expired session: rely on the signed state alone */
  }
  const path = await googleService.handleCallback(parse(callbackQuery, req.query), sessionUserId);
  res.redirect(302, `${env.webOrigin}${path}`);
};

export const googleSync: RequestHandler = async (req, res) => {
  res.json(await googleService.syncNow(getAuth(req), { ifStale: req.query.ifStale === "1" }));
};

export const googleDisconnect: RequestHandler = async (req, res) => {
  await googleService.disconnect(getAuth(req));
  res.status(204).end();
};

/** Google push notification. Always 200 quickly; the channel token is verified in the service. */
export const googleWebhook: RequestHandler = async (req, res) => {
  await googleService.handleWebhook({
    channelId: req.header("x-goog-channel-id"),
    token: req.header("x-goog-channel-token"),
    state: req.header("x-goog-resource-state"),
  });
  res.status(200).end();
};

export const googleDrive: RequestHandler = async (req, res) => {
  const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
  res.json(await googleService.setDriveNotes(getAuth(req), enabled));
};

export const googleDriveSync: RequestHandler = async (req, res) => {
  await googleService.syncDriveNow(getAuth(req));
  res.json(await googleService.status(getAuth(req)));
};
