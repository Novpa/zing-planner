import type { RequestHandler } from "express";
import { z } from "zod";
import { parse } from "../lib/http";
import { logoFile } from "../services/companies.service";

export const logo: RequestHandler = async (req, res) => {
  const { id, file } = parse(z.object({ id: z.string().min(1), file: z.string().min(1) }), req.params);
  const found = await logoFile(id, file);
  // A new logo gets a new random name, so this one never changes.
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.type(found.mime).sendFile(found.path, (err) => err && !res.headersSent && res.status(404).end());
};
