import type { RequestHandler } from "express";
import { createChannelSchema, listMessagesQuerySchema, openDmSchema, sendMessageSchema } from "@orbit/shared";
import { idParams, parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as chatService from "../services/chat.service";

export const listChannels: RequestHandler = async (req, res) => {
  res.json({ channels: await chatService.listChannels(getAuth(req)) });
};

export const browseChannels: RequestHandler = async (req, res) => {
  res.json({ channels: await chatService.browseChannels(getAuth(req)) });
};

export const getChannel: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ channel: await chatService.getChannel(getAuth(req), id) });
};

export const createChannel: RequestHandler = async (req, res) => {
  res.status(201).json({ channel: await chatService.createChannel(getAuth(req), parse(createChannelSchema, req.body)) });
};

export const join: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json({ channel: await chatService.join(getAuth(req), id) });
};

export const leave: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await chatService.leave(getAuth(req), id);
  res.status(204).end();
};

export const openDm: RequestHandler = async (req, res) => {
  const { userId } = parse(openDmSchema, req.body);
  res.json({ channel: await chatService.openDm(getAuth(req), userId) });
};

export const listMessages: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  res.json(await chatService.listMessages(getAuth(req), id, parse(listMessagesQuerySchema, req.query)));
};

export const sendMessage: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const { body } = parse(sendMessageSchema, req.body);
  res.status(201).json({ message: await chatService.sendMessage(getAuth(req), id, body) });
};

export const editMessage: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  const { body } = parse(sendMessageSchema, req.body);
  res.json({ message: await chatService.editMessage(getAuth(req), id, body) });
};

export const deleteMessage: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await chatService.deleteMessage(getAuth(req), id);
  res.status(204).end();
};

export const markRead: RequestHandler = async (req, res) => {
  const { id } = parse(idParams, req.params);
  await chatService.markRead(getAuth(req), id);
  res.status(204).end();
};

export const presence: RequestHandler = async (_req, res) => {
  res.json({ online: await chatService.presence() });
};
