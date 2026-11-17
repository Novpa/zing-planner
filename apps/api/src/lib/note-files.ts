import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "./env";

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
export const MIME_BY_EXT = Object.fromEntries(Object.entries(EXT).map(([mime, ext]) => [ext, mime]));

/** Images in notes, on disk under NOTE_FILES_DIR as "<noteId>/<random>.<ext>". */
export function noteFilePath(noteId: string, file: string) {
  if (!/^[a-z0-9]+$/i.test(noteId) || !/^[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(file)) throw new Error("Invalid file");
  const full = path.resolve(env.noteFilesDir, noteId, file);
  if (!full.startsWith(env.noteFilesDir + path.sep)) throw new Error("Invalid file");
  return full;
}

export async function saveNoteFile(noteId: string, mime: string, data: Buffer) {
  const file = `${randomBytes(12).toString("hex")}.${EXT[mime]}`;
  const full = noteFilePath(noteId, file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  return file;
}

/** Company logos, under NOTE_FILES_DIR/_companies (note ids never start with "_"). */
export function companyLogoPath(companyId: string, file: string) {
  if (!/^[a-z0-9]+$/i.test(companyId) || !/^[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(file)) throw new Error("Invalid file");
  const full = path.resolve(env.noteFilesDir, "_companies", companyId, file);
  if (!full.startsWith(env.noteFilesDir + path.sep)) throw new Error("Invalid file");
  return full;
}

export async function saveCompanyLogo(companyId: string, mime: string, data: Buffer) {
  const file = `${randomBytes(12).toString("hex")}.${EXT[mime]}`;
  const full = companyLogoPath(companyId, file);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  return file;
}
