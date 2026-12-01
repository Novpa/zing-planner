"use client";

import { useCallback, useState } from "react";
import { FILE_MAX_BYTES, type FileRef, type StartUploadDTO } from "@orbit/shared";
import { api } from "./api";

/** "1.2 MB" */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Sends the bytes straight to storage (not through Zing Planner's server), reporting progress. */
function put(url: string, file: File, mime: string, onProgress: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", mime); // must match what the link was signed for
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("The upload was refused. Please try again.")));
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(file);
  });
}

/** One file, start to finish: Zing Planner records it, the browser uploads it, Zing Planner checks it arrived. */
async function uploadOne(tableId: string, file: File, onProgress: (fraction: number) => void): Promise<FileRef> {
  const start = await api<StartUploadDTO>(`/tables/${tableId}/files`, { method: "POST", json: { name: file.name, size: file.size, mime: file.type } });
  await put(start.uploadUrl, file, start.file.mime, onProgress);
  return (await api<{ file: FileRef }>(`/tables/files/${start.file.id}/complete`, { method: "POST" })).file;
}

export interface Upload {
  key: string;
  name: string;
  /** 0–1 */
  progress: number;
  error?: string;
}

const PARALLEL = 3;

/**
 * Uploads for one cell, with progress for each file. Every file is handed to `onUploaded` as soon as it's
 * done, so one failure doesn't lose the others. Uploads carry on if the panel showing them closes.
 */
export function useUploader(tableId: string, onUploaded: (file: FileRef) => unknown) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const patch = (key: string, p: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)));

  const upload = useCallback(
    async (files: File[]) => {
      const jobs = files.map((file) => ({ file, key: `${file.name}:${file.size}:${Math.random().toString(36).slice(2)}` }));
      setUploads((list) => [
        ...list,
        ...jobs.map(({ file, key }) => ({
          key,
          name: file.name,
          progress: 0,
          ...(file.size > FILE_MAX_BYTES && { error: `Too big: files can be up to ${formatBytes(FILE_MAX_BYTES)}` }),
        })),
      ]);
      const queue = jobs.filter((j) => j.file.size <= FILE_MAX_BYTES);
      const worker = async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const { file, key } = job;
          try {
            const ref = await uploadOne(tableId, file, (progress) => patch(key, { progress }));
            await onUploaded(ref);
            setUploads((list) => list.filter((u) => u.key !== key));
          } catch (err) {
            patch(key, { error: err instanceof Error ? err.message : "Upload failed" });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
    },
    [tableId, onUploaded],
  );

  const dismiss = (key: string) => setUploads((list) => list.filter((u) => u.key !== key));
  return { uploads, upload, dismiss, busy: uploads.some((u) => !u.error) };
}
