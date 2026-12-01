import { randomBytes } from "node:crypto";
import type { DataFile } from "@prisma/client";
import { FILE_MAX_BYTES, REMOVED_FILES_KEPT_DAYS, isPreviewable, type FileRef, type StartUploadDTO, type StartUploadInput } from "@orbit/shared";
import { HttpError, notFound } from "../lib/http";
import { prisma } from "../lib/prisma";
import { getStorage } from "../lib/storage";
import { currentCompanyId } from "../lib/tenant";
import type { AccessClaims } from "../lib/tokens";
import { findVisibleTable } from "./tables.service";

/**
 * Files in table cells. The browser uploads straight to storage (R2) with a short-lived link, then asks
 * Zing Planner to confirm it arrived; only confirmed files can go in a cell. Opening a file checks the table's
 * access every time and redirects to a link that expires in minutes. A file taken out of every cell is
 * kept for REMOVED_FILES_KEPT_DAYS (so Undo can bring it back), then deleted by `sweepRemovedFiles`.
 */

/** Uploads that were started but never confirmed are cleared after a day. */
const ABANDONED_MS = 24 * 60 * 60_000;

const toRef = (f: Pick<DataFile, "id" | "name" | "size" | "mime">): FileRef => ({ id: f.id, name: f.name, size: f.size, mime: f.mime });

function storage() {
  const s = getStorage();
  if (!s) throw new HttpError(503, "File storage isn't set up on the server", "files_disabled");
  return s;
}

/** Browsers sometimes send no type (e.g. .heic, .dwg): stored as a plain download then. */
const cleanMime = (mime: string) => (/^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime.toLowerCase() : "application/octet-stream");

export async function startUpload(auth: AccessClaims, tableId: string, input: Required<StartUploadInput>): Promise<StartUploadDTO> {
  const store = storage();
  await findVisibleTable(auth, tableId);
  void clearAbandoned();
  const id = randomBytes(12).toString("hex");
  const mime = cleanMime(input.mime);
  const file = await prisma.dataFile.create({
    data: { id, tableId, key: `${currentCompanyId()}/tables/${tableId}/${id}`, name: input.name, size: input.size, mime, uploadedById: auth.sub },
  });
  return { file: toRef(file), uploadUrl: await store.uploadUrl(file.key, mime) };
}

/** Step 2: the bytes are in storage. Checks they really are (and aren't over the limit). */
export async function completeUpload(auth: AccessClaims, fileId: string): Promise<FileRef> {
  const store = storage();
  const file = await prisma.dataFile.findUnique({ where: { id: fileId } });
  if (!file) throw notFound("File");
  await findVisibleTable(auth, file.tableId);
  if (file.status === "ready") return toRef(file);
  const size = await store.size(file.key);
  if (size === null) throw new HttpError(409, "The upload didn't arrive. Please try again.", "upload_missing");
  if (size > FILE_MAX_BYTES) {
    await store.remove([file.key]).catch(() => {});
    await prisma.dataFile.delete({ where: { id: file.id } });
    throw new HttpError(400, `Files can be up to ${FILE_MAX_BYTES / 1024 / 1024} MB`, "file_too_large");
  }
  return toRef(await prisma.dataFile.update({ where: { id: file.id }, data: { status: "ready", size } }));
}

/** A link to open (images, PDFs… in the browser) or download the file, for someone who can see its table. */
export async function openUrl(auth: AccessClaims, fileId: string, download: boolean) {
  const store = storage();
  const file = await prisma.dataFile.findFirst({ where: { id: fileId, status: "ready" } });
  if (!file) throw notFound("File");
  await findVisibleTable(auth, file.tableId);
  return store.downloadUrl(file.key, { name: file.name, mime: file.mime, inline: !download && isPreviewable(file.mime) });
}

/**
 * Cells may only hold this table's own, confirmed files, exactly as stored (so nobody can point a
 * cell at another table's file, or rename one by editing the cell).
 */
export async function checkFileRefs(tableId: string, refs: FileRef[]) {
  if (!refs.length) return;
  const ids = [...new Set(refs.map((r) => r.id))];
  const files = new Map((await prisma.dataFile.findMany({ where: { id: { in: ids }, tableId, status: "ready" } })).map((f) => [f.id, f]));
  for (const ref of refs) {
    const f = files.get(ref.id);
    if (!f || f.name !== ref.name || f.size !== ref.size || f.mime !== ref.mime) throw new HttpError(400, "That file isn't part of this table", "invalid_file");
  }
}

/** A table deleted for good takes its files with it (the database rows go by cascade). */
export async function removeTableFiles(tableId: string) {
  const store = getStorage();
  if (!store) return;
  const files = await prisma.dataFile.findMany({ where: { tableId }, select: { key: true } });
  await store.remove(files.map((f) => f.key)).catch((err) => console.warn(`[files] couldn't delete files of table ${tableId}`, err));
}

/** Best effort, in the background: uploads nobody confirmed (closed tab, failed network) stop taking space. */
async function clearAbandoned() {
  try {
    const stale = await prisma.dataFile.findMany({ where: { status: "pending", createdAt: { lt: new Date(Date.now() - ABANDONED_MS) } }, select: { id: true, key: true }, take: 200 });
    if (!stale.length) return;
    await storage().remove(stale.map((f) => f.key));
    await prisma.dataFile.deleteMany({ where: { id: { in: stale.map((f) => f.id) } } });
  } catch (err) {
    console.warn("[files] cleanup of abandoned uploads failed", err);
  }
}

const DAY_MS = 24 * 60 * 60_000;
const SWEEP_BATCH = 1000;

/**
 * Runs in the background (every company at once). Notes when a file stopped being in any cell (and
 * forgets that if it's back, e.g. after Undo), then deletes files that have been out of every cell for
 * REMOVED_FILES_KEPT_DAYS: from storage first, then from the database.
 */
export async function sweepRemovedFiles(now = new Date()) {
  // Which files are in a cell right now: any { id } inside a list in a row of a table that has files.
  await prisma.$executeRaw`
    WITH used AS (
      SELECT DISTINCT f->>'id' AS id
      FROM "DataRow" r
      CROSS JOIN LATERAL jsonb_each(r."values") AS kv(key, val)
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(kv.val) = 'array' THEN kv.val ELSE '[]'::jsonb END) AS f
      WHERE r."tableId" IN (SELECT DISTINCT "tableId" FROM "DataFile" WHERE status = 'ready')
        AND jsonb_typeof(f) = 'object' AND f->>'id' IS NOT NULL
    )
    UPDATE "DataFile" d
    SET "detachedAt" = CASE WHEN d.id IN (SELECT id FROM used) THEN NULL ELSE COALESCE(d."detachedAt", ${now}) END
    WHERE d.status = 'ready'
      AND (d."detachedAt" IS NULL) = (d.id NOT IN (SELECT id FROM used))`;

  const store = getStorage();
  if (!store) return { deleted: 0 };
  const cutoff = new Date(now.getTime() - REMOVED_FILES_KEPT_DAYS * DAY_MS);
  let deleted = 0;
  for (;;) {
    const expired = await prisma.dataFile.findMany({ where: { detachedAt: { lt: cutoff } }, select: { id: true, key: true }, take: SWEEP_BATCH });
    if (!expired.length) break;
    await store.remove(expired.map((f) => f.key));
    await prisma.dataFile.deleteMany({ where: { id: { in: expired.map((f) => f.id) } } });
    deleted += expired.length;
    if (expired.length < SWEEP_BATCH) break;
  }
  if (deleted) console.log(`[files] deleted ${deleted} file(s) removed from tables over ${REMOVED_FILES_KEPT_DAYS} days ago`);
  return { deleted };
}

