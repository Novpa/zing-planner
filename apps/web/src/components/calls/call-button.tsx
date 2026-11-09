"use client";

import Link from "next/link";
import { Video } from "lucide-react";
import type { StartCallInput } from "@orbit/shared";
import { useCalls, useCallsStatus, useStartCall } from "@/lib/calls";
import { cn } from "@/lib/cn";

/** "Video call" for a chat conversation: joins the live call there, or starts one. */
export function ChannelCallButton({ channelId }: { channelId: string }) {
  const { data: status } = useCallsStatus();
  const { data: calls } = useCalls(channelId);
  const start = useStartCall();
  if (!status?.enabled) return null;
  const live = calls?.find((c) => !c.endedAt);

  if (live) {
    return (
      <Link
        href={`/calls/${live.id}`}
        className="ml-auto inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700 md:h-9"
      >
        <Video className="size-4" /> Join call
        {live.participants.length > 0 && <span className="rounded-full bg-white/20 px-1.5 text-xs">{live.participants.length}</span>}
      </Link>
    );
  }
  return <StartCallButton input={{ channelId }} className="ml-auto" label="Start a video call" iconOnly pending={start.isPending} onStart={start.mutate} />;
}

export function StartCallButton({
  input,
  label,
  iconOnly,
  className,
  pending,
  onStart,
}: {
  input: StartCallInput;
  label: string;
  iconOnly?: boolean;
  className?: string;
  pending?: boolean;
  onStart: (input: StartCallInput) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onStart(input)}
      disabled={pending}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      className={cn(
        "inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg text-sm text-muted hover:bg-foreground/5 hover:text-foreground disabled:opacity-50 md:h-9",
        iconOnly ? "w-11 md:w-9" : "px-3",
        className,
      )}
    >
      <Video className="size-[18px]" />
      {!iconOnly && label}
    </button>
  );
}
