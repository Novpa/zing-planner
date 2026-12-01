"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Download,
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Paperclip,
  Upload,
  X,
} from "lucide-react";
import {
  FILE_MAX_BYTES,
  FILES_PER_CELL,
  REMOVED_FILES_KEPT_DAYS,
  fileUrl,
  isImage,
  type FileRef,
} from "@orbit/shared";
import { formatBytes, useUploader } from "@/lib/table-files";
import { cn } from "@/lib/cn";

/** An icon that says what kind of file it is. */
export function FileIcon({
  mime,
  className,
}: {
  mime: string;
  className?: string;
}) {
  const Icon = mime.startsWith("image/")
    ? FileImage
    : mime.startsWith("video/")
      ? FileVideo
      : mime.startsWith("audio/")
        ? FileAudio
        : /spreadsheet|excel|csv/.test(mime)
          ? FileSpreadsheet
          : /zip|compressed|x-tar|x-7z|rar/.test(mime)
            ? FileArchive
            : /pdf|word|document|text|presentation|powerpoint/.test(mime)
              ? FileText
              : File;
  return <Icon className={className} aria-hidden />;
}

/** Images show a small picture of themselves (loaded through Zing Planner's access check). */
function Thumb({ file, size }: { file: FileRef; size: number }) {
  const [failed, setFailed] = useState(false);
  if (!isImage(file.mime) || failed)
    return (
      <span
        className="flex shrink-0 items-center justify-center rounded bg-foreground/5 text-muted"
        style={{ width: size, height: size }}
      >
        <FileIcon
          mime={file.mime}
          className={size > 24 ? "size-5" : "size-3.5"}
        />
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- private file behind sign-in, redirected to storage
    <img
      src={fileUrl(file.id)}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="shrink-0 rounded object-cover"
      style={{ width: size, height: size }}
    />
  );
}

/** A Files cell in the grid: the first few files, then "+N". */
export function FilesCell({ files }: { files: FileRef[] }) {
  const shown = files.slice(0, 2);
  return (
    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
      {shown.map((f) => (
        <span
          key={f.id}
          className="flex min-w-0 max-w-40 shrink items-center gap-1 rounded-md border border-border bg-surface py-0.5 pl-0.5 pr-1.5 text-xs"
        >
          <Thumb file={f} size={18} />
          <span className="truncate">{f.name}</span>
        </span>
      ))}
      {files.length > shown.length && (
        <span className="shrink-0 text-xs text-muted">
          +{files.length - shown.length}
        </span>
      )}
    </span>
  );
}

const hasFiles = (e: React.DragEvent) =>
  Array.from(e.dataTransfer.types).includes("Files");

/**
 * Everything about one Files cell: open, download or remove each file, and add more (button, drag and
 * drop, or paste). Shown in a popover from the grid and inline in the row panel.
 */
export function FilesPanel({
  tableId,
  files,
  onAdd,
  onRemove,
  initial,
  className,
}: {
  tableId: string;
  files: FileRef[];
  onAdd: (file: FileRef) => unknown;
  onRemove: (file: FileRef) => void;
  /** Files dropped or pasted on the cell itself: uploaded straight away. */
  initial?: File[];
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { uploads, upload, dismiss } = useUploader(tableId, onAdd);
  const room =
    FILES_PER_CELL - files.length - uploads.filter((u) => !u.error).length;
  const started = useRef(false);
  const [tooMany, setTooMany] = useState(false);

  const add = (list: File[]) => {
    if (!list.length) return;
    setTooMany(list.length > room);
    if (room > 0) void upload(list.slice(0, room));
  };
  useEffect(() => {
    if (!initial?.length || started.current) return; // once, even when React runs effects twice in development
    started.current = true;
    add(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the files the panel opened with
  }, []);

  return (
    <div
      className={cn("space-y-2", className)}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        add(Array.from(e.dataTransfer.files));
      }}
      onPaste={(e) => {
        const pasted = Array.from(e.clipboardData.files);
        if (!pasted.length) return;
        e.preventDefault();
        add(pasted);
      }}
    >
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((f) => (
            <li
              key={f.id}
              className="group/f flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-foreground/5"
            >
              <a
                href={fileUrl(f.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 flex-1 items-center gap-2"
                title={`Open ${f.name}`}
              >
                <Thumb file={f} size={32} />
                <span className="min-w-0">
                  <span className="block truncate text-sm hover:underline">
                    {f.name}
                  </span>
                  <span className="block text-xs text-muted">
                    {formatBytes(f.size)}
                  </span>
                </span>
              </a>
              <a
                href={fileUrl(f.id, { download: true })}
                className="rounded p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground"
                aria-label={`Download ${f.name}`}
                title="Download"
              >
                <Download className="size-4" />
              </a>
              <button
                onClick={() => onRemove(f)}
                className="rounded p-1.5 text-muted hover:bg-danger/10 hover:text-danger"
                aria-label={`Remove ${f.name}`}
                title={`Remove (Undo in History brings it back for ${REMOVED_FILES_KEPT_DAYS} days)`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {uploads.length > 0 && (
        <ul className="space-y-1" aria-live="polite">
          {uploads.map((u) => (
            <li
              key={u.key}
              className="rounded-lg border border-border px-2 py-1.5 text-sm"
            >
              <div className="flex items-center gap-2">
                {u.error ? (
                  <AlertCircle
                    className="size-4 shrink-0 text-danger"
                    aria-hidden
                  />
                ) : (
                  <Upload className="size-4 shrink-0 text-muted" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate">{u.name}</span>
                {u.error ? (
                  <button
                    onClick={() => dismiss(u.key)}
                    className="rounded p-0.5 text-muted hover:text-foreground"
                    aria-label="Dismiss"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : (
                  <span className="text-xs tabular-nums text-muted">
                    {Math.round(u.progress * 100)}%
                  </span>
                )}
              </div>
              {u.error ? (
                <p className="mt-0.5 text-xs text-danger">{u.error}</p>
              ) : (
                <div
                  className="mt-1.5 h-1 overflow-hidden rounded-full bg-foreground/10"
                  role="progressbar"
                  aria-label={`Uploading ${u.name}`}
                  aria-valuenow={Math.round(u.progress * 100)}
                >
                  <div
                    className="h-full rounded-full bg-accent transition-[width]"
                    style={{ width: `${Math.max(4, u.progress * 100)}%` }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {tooMany && (
        <p className="text-xs text-danger">
          A cell can hold up to {FILES_PER_CELL} files; the extra ones
          weren&apos;t added.
        </p>
      )}

      <button
        onClick={() => input.current?.click()}
        disabled={room <= 0}
        className={cn(
          "flex w-full flex-col items-center gap-1 rounded-lg border border-dashed px-3 py-3 text-sm transition-colors disabled:opacity-50",
          over
            ? "border-accent bg-accent/5 text-accent"
            : "border-border text-muted hover:border-accent hover:text-foreground",
        )}
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Paperclip className="size-4" aria-hidden />{" "}
          {files.length ? "Add more files" : "Add files"}
        </span>
        <span className="text-xs">
          Drop or paste here · up to {formatBytes(FILE_MAX_BYTES)} each
        </span>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}
