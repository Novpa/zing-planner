"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Circle, Loader2, PhoneOff, Square, Video } from "lucide-react";
import type { CallDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { formatDuration, joinCall, leaveCall, pingCall, useCall, useCallsStatus, useStartCall } from "@/lib/calls";
import { canRecordInBrowser, useCallRecorder, type RecorderState } from "@/lib/use-call-recorder";
import { cn } from "@/lib/cn";
import { Avatar, Button } from "@/components/ui";
import { Modal } from "@/components/modal";
import { JitsiRoom } from "@/components/calls/jitsi-room";
import { RecordingList } from "@/components/calls/recording-list";

const HEARTBEAT_MS = 25_000;
/** Leaving is deferred a moment so React's dev double-mount (and quick remounts) don't end the call. */
const LEAVE_DELAY_MS = 1500;
const pendingLeaves = new Map<string, ReturnType<typeof setTimeout>>();

export default function CallPage() {
  const { callId } = useParams<{ callId: string }>();
  const { data: call, error } = useCall(callId);
  const { data: status } = useCallsStatus();

  if (error) return <Notice title="Call not found">This call doesn&apos;t exist or you don&apos;t have access to it.</Notice>;
  if (!call || !status) return <div className="-mx-4 -my-6 h-[calc(100dvh-3.5rem)] animate-pulse bg-foreground/[0.03] md:-mx-8 md:h-screen" />;
  if (!status.enabled) {
    return <Notice title="Video calls aren't set up yet">An admin needs to add the 8x8 JaaS keys to the server&apos;s .env (see the README).</Notice>;
  }
  if (call.endedAt) return <EndedCall call={call} />;
  return <LiveCall key={call.id} call={call} />;
}

function LiveCall({ call }: { call: CallDTO }) {
  const router = useRouter();
  const { data: me } = useMe();
  const recorder = useCallRecorder(call.id);
  const [confirmRecord, setConfirmRecord] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const leaving = useRef(false);
  const backHref = call.channelId ? `/chat/${call.channelId}` : "/calls";

  const { data: join, error: joinError } = useQuery({
    queryKey: ["calls", "join", call.id],
    queryFn: () => joinCall(call.id),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  // While the page is open: ping so others see we're here; leave when we navigate away or close the tab.
  useEffect(() => {
    if (!join) return;
    clearTimeout(pendingLeaves.get(call.id));
    pendingLeaves.delete(call.id);
    const ping = setInterval(() => pingCall(call.id).catch(() => {}), HEARTBEAT_MS);
    const onPageHide = () => leaveCall(call.id, { keepalive: true });
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(ping);
      window.removeEventListener("pagehide", onPageHide);
      pendingLeaves.set(
        call.id,
        setTimeout(() => {
          pendingLeaves.delete(call.id);
          leaveCall(call.id);
        }, LEAVE_DELAY_MS),
      );
    };
  }, [join, call.id]);

  const { stop } = recorder;
  const hangUp = useCallback(async () => {
    if (leaving.current) return;
    leaving.current = true;
    await stop(); // finish uploading the recording before leaving
    router.push(backHref);
  }, [stop, router, backHref]);

  const someoneElseRecording = call.recording && call.recording.by.id !== me?.id;
  const iAmRecording = recorder.state.status === "recording" || recorder.state.status === "finishing";

  return (
    <div className="-mx-4 -my-6 flex h-[calc(100dvh-3.5rem)] flex-col bg-black md:-mx-8 md:h-screen">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-3 py-2 md:px-4">
        <Link href={backHref} className="-ml-1 rounded-lg p-2 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Back">
          <ChevronLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-semibold">{call.title}</h1>
          <p className="text-xs text-muted">
            {call.participants.length ? `${call.participants.length} in the call` : "Waiting for people to join…"}
          </p>
        </div>
        <div className="flex -space-x-1.5" aria-label={`In the call: ${call.participants.map((p) => p.name).join(", ")}`}>
          {call.participants.slice(0, 5).map((p) => (
            <span key={p.id} className="rounded-full ring-2 ring-surface" title={p.name}>
              <Avatar name={p.name} color={p.avatarColor} size={26} />
            </span>
          ))}
        </div>
        <RecordButton
          state={recorder.state}
          blocked={!!someoneElseRecording}
          onStart={() => setConfirmRecord(true)}
          onStop={() => void recorder.stop()}
        />
        <Button variant="outline" className="h-11 text-danger md:h-9" onClick={hangUp}>
          <PhoneOff className="size-4" /> Leave
        </Button>
      </header>

      {call.recording && (
        <div role="status" className="flex shrink-0 items-center gap-2 bg-danger px-4 py-1.5 text-sm font-medium text-white">
          <Circle className="size-2.5 animate-pulse fill-current" aria-hidden />
          {iAmRecording ? "You're recording this call. Everyone in it can see this." : `${call.recording.by.name} is recording this call.`}
        </div>
      )}
      {recorder.state.status === "error" && (
        <div role="alert" className="flex shrink-0 items-center justify-between gap-3 bg-warning/20 px-4 py-2 text-sm">
          {recorder.state.message}
          <button className="text-xs underline" onClick={recorder.dismissError}>
            Dismiss
          </button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {joinError || roomError ? (
          <div className="grid h-full place-items-center p-6 text-center text-sm text-white/80">
            <div className="space-y-3">
              <p>{roomError ?? (joinError as Error).message}</p>
              <Button variant="outline" onClick={() => location.reload()}>
                Try again
              </Button>
            </div>
          </div>
        ) : join && me ? (
          <JitsiRoom join={join} displayName={me.name} onHangUp={hangUp} onMuteChange={recorder.setMicMuted} onError={setRoomError} />
        ) : (
          <div className="grid h-full place-items-center text-white/70">
            <Loader2 className="size-6 animate-spin" aria-label="Connecting" />
          </div>
        )}
      </div>

      {confirmRecord && (
        <Modal title="Record this call?" onClose={() => setConfirmRecord(false)}>
          <div className="space-y-4 px-5 pb-5 pt-2 text-sm">
            <p>Everyone in the call will see a red “recording” bar. Let them know before you start.</p>
            <ol className="list-decimal space-y-1.5 pl-5 text-muted">
              <li>
                In the window that opens, pick <strong className="text-foreground">this tab</strong> (Zing Planner).
              </li>
              <li>
                Keep <strong className="text-foreground">“Also share tab audio”</strong> switched on, or the others won&apos;t be heard.
              </li>
              <li>Keep this tab open until you stop. It saves as you go, so a crash only loses the last few seconds.</li>
            </ol>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button variant="ghost" onClick={() => setConfirmRecord(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setConfirmRecord(false);
                  void recorder.start();
                }}
              >
                <Circle className="size-3 fill-current" /> Start recording
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RecordButton({ state, blocked, onStart, onStop }: { state: RecorderState; blocked: boolean; onStart: () => void; onStop: () => void }) {
  const [supported, setSupported] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => setSupported(canRecordInBrowser()), []);
  useEffect(() => {
    if (state.status !== "recording") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.status]);

  if (state.status === "recording") {
    return (
      <Button variant="outline" className="h-11 border-danger/40 md:h-9" onClick={onStop}>
        <Square className="size-3.5 fill-danger text-danger" />
        <span className="tabular-nums">{formatDuration((now - state.startedAt) / 1000)}</span>
        <span className="sr-only">, stop recording</span>
        {state.pending > 2 && <span className="text-xs text-muted">· uploading</span>}
      </Button>
    );
  }
  if (state.status === "finishing" || state.status === "starting") {
    return (
      <Button variant="outline" className="h-11 md:h-9" disabled>
        <Loader2 className="size-4 animate-spin" /> {state.status === "starting" ? "Starting…" : "Saving…"}
      </Button>
    );
  }
  if (!supported || blocked) return null; // recording needs desktop Chrome/Edge; one recorder at a time
  return (
    <Button variant="outline" className="h-11 md:h-9" onClick={onStart}>
      <Circle className="size-3 fill-danger text-danger" /> Record
    </Button>
  );
}

function EndedCall({ call }: { call: CallDTO }) {
  const start = useStartCall();
  const minutes = Math.max(1, Math.round((new Date(call.endedAt!).getTime() - new Date(call.startedAt).getTime()) / 60_000));
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href={call.channelId ? `/chat/${call.channelId}` : "/calls"} className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ChevronLeft className="size-4" /> Back
      </Link>
      <div>
        <h1 className="text-xl font-semibold">{call.title}</h1>
        <p className="text-sm text-muted">
          Call ended · {new Date(call.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · {minutes} min
        </p>
      </div>
      {call.channelId && (
        <Button onClick={() => start.mutate({ channelId: call.channelId! })} disabled={start.isPending}>
          <Video className="size-4" /> Start a new call
        </Button>
      )}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Recordings</h2>
        <RecordingList recordings={call.recordings} />
      </section>
    </div>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={cn("mx-auto max-w-md space-y-2 py-16 text-center")}>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-sm text-muted">{children}</p>
      <Link href="/calls" className="text-sm text-accent hover:underline">
        Go to Calls
      </Link>
    </div>
  );
}
