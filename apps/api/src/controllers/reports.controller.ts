import type { RequestHandler } from "express";
import { reportQuerySchema } from "@orbit/shared";
import { parse } from "../lib/http";
import { getAuth } from "../middleware/auth";
import * as reportsService from "../services/reports.service";

export const summary: RequestHandler = async (req, res) => {
  res.json({ report: await reportsService.summary(getAuth(req), parse(reportQuerySchema, req.query)) });
};

export const timeEntriesCsv: RequestHandler = async (req, res) => {
  const query = parse(reportQuerySchema, req.query);
  const csv = await reportsService.timeEntriesCsv(getAuth(req), query);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  res
    .type("text/csv; charset=utf-8")
    .attachment(`zing-planner-time-${query.scope}-${day(query.from)}-to-${day(query.to)}.csv`)
    .send(csv);
};
