import fs from "node:fs/promises";
import path from "node:path";
import { env } from "./env";

/**
 * Call recordings on local disk under RECORDINGS_DIR. Keys look like "<callId>/<recordingId>.webm".
 * To keep them "forever", put this directory on a backed-up volume or sync it to object storage.
 */
export function recordingPath(key: string): string {
  const full = path.resolve(env.recordingsDir, key);
  if (!full.startsWith(env.recordingsDir + path.sep)) throw new Error("Invalid recording key");
  return full;
}

export async function appendRecordingChunk(key: string, data: Buffer) {
  const file = recordingPath(key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, data);
}

export async function removeRecordingFile(key: string) {
  await fs.rm(recordingPath(key), { force: true });
}
