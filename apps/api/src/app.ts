import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { env } from "./lib/env";
import { errorHandler } from "./lib/http";
import { apiRoutes } from "./routes";
import { outsideCompany } from "./lib/tenant";

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: env.webOrigins, credentials: true }));
  // Tables take pasted/imported batches of rows; everything else stays small.
  const json = express.json({ limit: "1mb" });
  const tableJson = express.json({ limit: "4mb" });
  app.use((req, res, next) => (req.path.startsWith("/api/v1/tables") ? tableJson : json)(req, res, next));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  // No company until requireAuth says which (lib/tenant.ts).
  app.use("/api/v1", (_req, _res, next) => outsideCompany(next), apiRoutes);

  app.use(errorHandler);
  return app;
}
