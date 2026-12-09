"use client";

import { useState } from "react";
import { Download, Loader2, Play, Trash2 } from "lucide-react";
import type { RecordingDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { formatBytes, formatDuration, useDeleteRecording } from "@/lib/calls";
import { Button } from "@/components/ui";

export function RecordingList({ recordings }: { recordings: RecordingDTO[] }) {
  if (!recordings.length) return <p className="text-sm text-muted">No recordings for this call.</p>;
  return (
    <ul className="space-y-3">
      {recordings.map((r) => (
        <RecordingItem key={r.id} recording={r} />
      ))}
    </ul>
  );
}

function RecordingItem({ recording: r }: { recording: RecordingDTO }) {
  const { data: me } = useMe();
  const remove = useDeleteRecording();
  const [playing, setPlaying] = useState(false);
  const src = `/api/v1${r.fileUrl}`;
  const canDelete = r.status !== "RECORDING" && (r.startedBy.id === me?.id || me?.role === "ADMIN");
  const when = new Date(r.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

  return (
    <li className="overflow-hidden rounded-xl border border-border bg-surface">
      {playing && (
        <video src={src} controls autoPlay className="aspect-video w-full bg-black" />
      )}
      <div className="flex flex-wrap items-center gap-3 p-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {when}
            {r.status === "RECORDING" && (
              <span className="ml-2 inline-flex items-center gap-1 text-xs text-danger">
                <Loader2 className="size-3 animate-spin" /> recording
              </span>
            )}
          </p>
          <p className="text-xs text-muted">
            Recorded by {r.startedBy.name}
            {r.durationSec != null && ` · ${formatDuration(r.durationSec)}`} · {formatBytes(r.sizeBytes)}
          </p>
        </div>
        {!playing && r.status === "READY" && (
          <Button variant="outline" className="h-11 md:h-9" onClick={() => setPlaying(true)}>
            <Play className="size-4" /> Play
          </Button>
        )}
        <a
          href={`${src}?download=1`}
          className="inline-flex h-11 items-center gap-2 rounded-lg px-3 text-sm hover:bg-foreground/5 md:h-9"
          aria-label={`Download recording from ${when}`}
        >
          <Download className="size-4" /> <span className="max-sm:sr-only">Download</span>
        </a>
        {canDelete && (
          <Button
            variant="ghost"
            className="h-11 px-2 text-muted hover:text-danger md:h-9"
            aria-label={`Delete recording from ${when}`}
            disabled={remove.isPending}
            onClick={async () => (await confirmDialog({ title: "Delete this recording?", message: "It's deleted for everyone. This can't be undone.", confirmLabel: "Delete", danger: true })) && remove.mutate(r.id)}
          >
            <Trash2 className="size-4" />
          </Button>
        )}
      </div>
    </li>
  );
}
