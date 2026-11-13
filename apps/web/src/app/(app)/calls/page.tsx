"use client";

import { useState } from "react";
import Link from "next/link";
import { format, isToday, isYesterday } from "date-fns";
import { ChevronDown, Circle, Film, Video } from "lucide-react";
import type { CallDTO } from "@orbit/shared";
import { useCalls, useCallsStatus, useStartCall } from "@/lib/calls";
import { cn } from "@/lib/cn";
import { Avatar, Button, EmptyState } from "@/components/ui";
import { RecordingList } from "@/components/calls/recording-list";
import { CallRowsSkeleton } from "@/components/skeletons";

function dayLabel(d: Date) {
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "EEE, MMM d");
}

export default function CallsPage() {
  const { data: status } = useCallsStatus();
  const { data: calls, isLoading } = useCalls();
  const start = useStartCall();
  const live = calls?.filter((c) => !c.endedAt) ?? [];
  const past = calls?.filter((c) => c.endedAt) ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold">Calls</h1>
        {status?.enabled && (
          <Button onClick={() => start.mutate({})} disabled={start.isPending} className="h-11 md:h-9">
            <Video className="size-4" /> New call
          </Button>
        )}
      </div>

      {status && !status.enabled && (
        <p className="rounded-xl border border-border bg-surface p-4 text-sm text-muted">
          Video calls aren&apos;t set up yet. An admin needs to add the 8x8 JaaS keys to the server (see the README).
        </p>
      )}
      {start.error && <p className="text-sm text-danger">{start.error.message}</p>}

      {live.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted">Happening now</h2>
          <ul className="space-y-2">
            {live.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/[0.06] p-3">
                <span className="relative flex size-2.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                  <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{c.title}</p>
                  <p className="text-xs text-muted">
                    Started by {c.startedBy.name} at {format(new Date(c.startedAt), "h:mm a")} · {c.participants.length} in the call
                    {c.recording && (
                      <span className="ml-1 text-danger">
                        · <Circle className="inline size-2 fill-current" /> recording
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex -space-x-1.5">
                  {c.participants.slice(0, 4).map((p) => (
                    <span key={p.id} className="rounded-full ring-2 ring-surface">
                      <Avatar name={p.name} color={p.avatarColor} size={24} />
                    </span>
                  ))}
                </div>
                <Link href={`/calls/${c.id}`} className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-3.5 text-sm font-medium text-white hover:bg-emerald-700 md:h-9">
                  <Video className="size-4" /> Join
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-muted">Recent calls</h2>
        {isLoading ? (
          <CallRowsSkeleton />
        ) : past.length ? (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {past.map((c) => (
              <PastCall key={c.id} call={c} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<Video className="size-6" />} title="No calls yet">
            Start one here, from a chat conversation, or from a calendar block.
          </EmptyState>
        )}
      </section>
    </div>
  );
}

function PastCall({ call }: { call: CallDTO }) {
  const [open, setOpen] = useState(false);
  const started = new Date(call.startedAt);
  const minutes = Math.max(1, Math.round((new Date(call.endedAt!).getTime() - started.getTime()) / 60_000));
  const recordings = call.recordings.length;
  return (
    <li>
      <button
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-foreground/[0.03]"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{call.title}</p>
          <p className="text-xs text-muted">
            {dayLabel(started)}, {format(started, "h:mm a")} · {minutes} min · started by {call.startedBy.name}
          </p>
        </div>
        {recordings > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-xs text-accent">
            <Film className="size-3" /> {recordings}
          </span>
        )}
        <ChevronDown className={cn("size-4 text-muted transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="px-4 pb-4">
          <RecordingList recordings={call.recordings} />
        </div>
      )}
    </li>
  );
}
