import express, { Router } from "express";
import { SPREADSHEET_MAX_BYTES } from "@orbit/shared";
import * as tables from "../controllers/tables.controller";
import { requireAuth, requireFeature } from "../middleware/auth";

export const tablesRoutes = Router();
tablesRoutes.use(requireAuth, requireFeature("tables"));

// Visibility follows the table's space (enforced in the tables service). Live updates go over Socket.IO.
tablesRoutes.get("/search", tables.search);
tablesRoutes.get("/archived", tables.archived);
// Import: the dialog sends an .xlsx here to read its sheets and merged cells.
tablesRoutes.post("/import/xlsx", express.raw({ type: "*/*", limit: SPREADSHEET_MAX_BYTES }), tables.readImport);
tablesRoutes.post("/", tables.create);
tablesRoutes.get("/:id", tables.get);
tablesRoutes.patch("/:id", tables.update);
tablesRoutes.post("/:id/archive", tables.archive);
tablesRoutes.post("/:id/restore", tables.restore);
tablesRoutes.delete("/:id", tables.remove);
tablesRoutes.post("/:id/columns", tables.createColumn);
tablesRoutes.patch("/columns/:id", tables.updateColumn);
tablesRoutes.delete("/columns/:id", tables.deleteColumn);
tablesRoutes.post("/:id/rows", tables.createRows);
tablesRoutes.patch("/rows/:id", tables.updateRow);
tablesRoutes.post("/:id/rows/delete", tables.deleteRows);
tablesRoutes.post("/:id/views", tables.createView);
tablesRoutes.patch("/views/:id", tables.updateView);
tablesRoutes.delete("/views/:id", tables.deleteView);
// Merged cells, like Excel's (shown when the table is in its own order).
tablesRoutes.post("/:id/merges", tables.merge);
tablesRoutes.patch("/:id/merges/:mergeId", tables.setMergeValue);
tablesRoutes.delete("/:id/merges/:mergeId", tables.unmerge);
// Who changed what (kept forever); anyone who can edit the table can undo a change.
tablesRoutes.get("/:id/history", tables.listHistory);
tablesRoutes.post("/history/:id/restore", tables.restoreChange);
// Files in cells: the browser uploads straight to storage, then confirms; opening checks access and redirects.
tablesRoutes.post("/:id/files", requireFeature("files"), tables.startUpload);
tablesRoutes.post("/files/:id/complete", requireFeature("files"), tables.completeUpload);
tablesRoutes.get("/files/:id", requireFeature("files"), tables.openFile);
