"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RECORDING_CHUNK_MS, type RecordingDTO } from "@orbit/shared";
import { api, ApiError } from "./api";

export type RecorderState =
  | { status: "idle" }
  | { status: "starting" }
  | { status: "recording"; startedAt: number; uploadedBytes: number; pending: number }
  | { status: "finishing"; pending: number }
  | { status: "error"; message: string };

const MIME_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];

/**
 * Recording happens in the host's browser: they share this tab (with its audio, which carries
 * everyone else's voices) and we mix in their own microphone. Needs desktop Chrome or Edge.
 */
export function canRecordInBrowser() {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return false;
  if (!navigator.mediaDevices?.getDisplayMedia) return false;
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Session {
  recording: RecordingDTO;
  recorder: MediaRecorder;
  streams: MediaStream[];
  audio: AudioContext;
  micGain: GainNode | null;
  startedAt: number;
  nextSeq: number;
  uploadedBytes: number;
  pending: number;
  queue: Promise<void>;
  failed: boolean;
  stopping: Promise<RecordingDTO | null> | null;
}

export function useCallRecorder(callId: string) {
  const [state, setState] = useState<RecorderState>({ status: "idle" });
  const session = useRef<Session | null>(null);
  const stopRef = useRef<() => Promise<RecordingDTO | null>>(async () => null);

  const report = useCallback((s: Session) => {
    if (s.failed) return;
    setState(s.stopping ? { status: "finishing", pending: s.pending } : { status: "recording", startedAt: s.startedAt, uploadedBytes: s.uploadedBytes, pending: s.pending });
  }, []);

  const cleanup = (s: Session) => {
    s.streams.forEach((stream) => stream.getTracks().forEach((t) => t.stop()));
    s.audio.close().catch(() => {});
  };

  /** Pieces go up one at a time, in order, with retries; the server ignores repeats. */
  const enqueue = useCallback(
    (s: Session, blob: Blob) => {
      const seq = s.nextSeq++;
      s.pending++;
      report(s);
      s.queue = s.queue.then(async () => {
        if (s.failed) return;
        for (let attempt = 0; ; attempt++) {
          try {
            await api(`/calls/recordings/${s.recording.id}/chunks/${seq}`, {
              method: "PUT",
              body: blob,
              headers: { "Content-Type": "application/octet-stream" },
            });
            s.uploadedBytes += blob.size;
            break;
          } catch (err) {
            const closed = err instanceof ApiError && err.code === "recording_closed";
            if (closed || attempt >= RETRY_DELAYS_MS.length) {
              s.failed = true;
              void stopRef.current(); // keeps everything uploaded so far
              setState({ status: "error", message: "Upload failed, so recording stopped. Everything sent so far is saved." });
              return;
            }
            await sleep(RETRY_DELAYS_MS[attempt]);
          }
        }
        s.pending--;
        report(s);
      });
    },
    [report],
  );

  const stop = useCallback(async (): Promise<RecordingDTO | null> => {
    const s = session.current;
    if (!s) return null;
    s.stopping ??= (async () => {
      if (!s.failed) setState({ status: "finishing", pending: s.pending });
      const stopped = new Promise<void>((resolve) => (s.recorder.onstop = () => resolve()));
      if (s.recorder.state !== "inactive") s.recorder.stop();
      else s.recorder.onstop?.(new Event("stop"));
      await stopped; // the final piece has been queued
      cleanup(s);
      await s.queue;
      try {
        const durationSec = Math.round((Date.now() - s.startedAt) / 1000);
        const { recording } = await api<{ recording: RecordingDTO }>(`/calls/recordings/${s.recording.id}/complete`, {
          method: "POST",
          json: { durationSec },
        });
        if (!s.failed) setState({ status: "idle" });
        return recording;
      } catch {
        // The server closes it on its own after a couple of minutes with whatever arrived.
        if (!s.failed) setState({ status: "idle" });
        return null;
      } finally {
        if (session.current === s) session.current = null;
      }
    })();
    return s.stopping;
  }, []);

  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  const start = useCallback(async () => {
    if (session.current) return;
    setState({ status: "starting" });
    const streams: MediaStream[] = [];
    try {
      // `preferCurrentTab` makes Chrome offer just this tab, with "share tab audio" ticked.
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 24 },
        audio: true,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
        systemAudio: "exclude",
      } as DisplayMediaStreamOptions);
      streams.push(display);
      if (!display.getAudioTracks().length) {
        throw new Error("No sound was shared. Start again and keep “Also share tab audio” switched on, or you'd only record silence.");
      }
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => null);
      if (mic) streams.push(mic);

      // One audio track: everyone else (tab audio) + the host's own voice.
      const audio = new AudioContext();
      const out = audio.createMediaStreamDestination();
      audio.createMediaStreamSource(display).connect(out);
      let micGain: GainNode | null = null;
      if (mic) {
        micGain = audio.createGain();
        audio.createMediaStreamSource(mic).connect(micGain).connect(out);
      }
      const mixed = new MediaStream([...display.getVideoTracks(), ...out.stream.getAudioTracks()]);
      const mimeType = MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? "video/webm";

      const { recording } = await api<{ recording: RecordingDTO }>(`/calls/${callId}/recordings`, { method: "POST", json: { mimeType } });
      const recorder = new MediaRecorder(mixed, { mimeType, videoBitsPerSecond: 1_500_000, audioBitsPerSecond: 96_000 });
      const s: Session = {
        recording,
        recorder,
        streams,
        audio,
        micGain,
        startedAt: Date.now(),
        nextSeq: 0,
        uploadedBytes: 0,
        pending: 0,
        queue: Promise.resolve(),
        failed: false,
        stopping: null,
      };
      session.current = s;
      recorder.ondataavailable = (e) => e.data.size > 0 && enqueue(s, e.data);
      // The browser's own "Stop sharing" button ends the recording too.
      display.getVideoTracks()[0].addEventListener("ended", () => void stop());
      recorder.start(RECORDING_CHUNK_MS);
      report(s);
    } catch (err) {
      streams.forEach((stream) => stream.getTracks().forEach((t) => t.stop()));
      const cancelled = err instanceof DOMException && err.name === "NotAllowedError";
      setState(
        cancelled
          ? { status: "idle" }
          : { status: "error", message: err instanceof Error ? err.message : "Couldn't start recording" },
      );
    }
  }, [callId, enqueue, report, stop]);

  /** Follow the host's mute button in the call, so muted means muted in the recording too. */
  const setMicMuted = useCallback((muted: boolean) => {
    const gain = session.current?.micGain;
    if (gain) gain.gain.value = muted ? 0 : 1;
  }, []);

  const active = state.status === "recording" || state.status === "finishing";
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);

  return { state, start, stop, setMicMuted, dismissError: () => setState({ status: "idle" }) };
}
