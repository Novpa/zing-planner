"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PhoneOff, Video } from "lucide-react";
import type { CallDTO } from "@orbit/shared";
import { getSocket } from "@/lib/socket";
import { Avatar } from "@/components/ui";

const RING_MS = 45_000;

/** A short two-note chime. Browsers may block sound until the page has been clicked once; that's fine. */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      const t = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1000);
  } catch {
    /* no audio */
  }
}

/** "Alice is calling" cards for calls started in your DMs and channels. */
export function IncomingCalls({ meId }: { meId: string }) {
  const [ringing, setRinging] = useState<CallDTO[]>([]);
  const pathname = usePathname();

  useEffect(() => {
    const socket = getSocket();
    const onRing = (call: CallDTO) => {
      setRinging((r) => [call, ...r.filter((c) => c.id !== call.id)].slice(0, 3));
      chime();
      setTimeout(() => setRinging((r) => r.filter((c) => c.id !== call.id)), RING_MS);
    };
    // Stop ringing once the call ends or I've joined it (e.g. from another tab).
    const onUpdate = (call: CallDTO) => {
      if (call.endedAt || call.participants.some((p) => p.id === meId)) setRinging((r) => r.filter((c) => c.id !== call.id));
    };
    socket.on("call:ringing", onRing);
    socket.on("call:updated", onUpdate);
    return () => {
      socket.off("call:ringing", onRing);
      socket.off("call:updated", onUpdate);
    };
  }, [meId]);

  const visible = ringing.filter((c) => pathname !== `/calls/${c.id}`);
  const dismiss = (id: string) => setRinging((r) => r.filter((c) => c.id !== id));

  return (
    <div className="fixed inset-x-4 top-4 z-50 flex flex-col items-center gap-2 md:inset-x-auto md:right-4 md:w-96" aria-live="assertive">
      {visible.map((call) => (
        <div key={call.id} role="group" aria-label={`Incoming call from ${call.startedBy.name}`} className="animate-slide-in flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-3 shadow-2xl">
          <span className="relative">
            <Avatar name={call.startedBy.name} color={call.startedBy.avatarColor} size={40} />
            <span className="absolute -inset-1 animate-ping rounded-full border-2 border-emerald-500/60" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{call.startedBy.name}</p>
            <p className="truncate text-xs text-muted">{call.title.startsWith("#") ? `Started a call in ${call.title}` : "is calling you"}</p>
          </div>
          <button
            onClick={() => dismiss(call.id)}
            className="grid size-11 place-items-center rounded-full bg-foreground/5 text-muted hover:text-danger"
            aria-label="Dismiss"
          >
            <PhoneOff className="size-4" />
          </button>
          <Link
            href={`/calls/${call.id}`}
            onClick={() => dismiss(call.id)}
            className="grid size-11 place-items-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700"
            aria-label={`Join ${call.title}`}
          >
            <Video className="size-5" />
          </Link>
        </div>
      ))}
    </div>
  );
}
