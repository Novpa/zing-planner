"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ASSISTANT_AUDIO_MAX_SECONDS, type AssistantTranscriptDTO } from "@orbit/shared";
import { api } from "./api";

/** Speech only: Opus at a low bitrate keeps a 2-minute clip well under a megabyte. */
const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export const canRecordVoice = () =>
  typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

export type VoiceState = "idle" | "recording" | "transcribing";

/**
 * Mic button for the assistant: record, then the API turns the clip into text and `onText` gets it.
 * Stops by itself after ASSISTANT_AUDIO_MAX_SECONDS.
 */
export function useVoiceInput(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const keep = useRef(true); // false when cancelled: the clip is thrown away
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const start = useCallback(async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone access is blocked. Allow it in your browser's site settings, then try again."
          : "No microphone found.",
      );
      return;
    }
    const mimeType = MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    let startedAt = 0;
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      recorder.current = null;
      if (!keep.current || !chunks.length) return setState("idle");
      setState("transcribing");
      try {
        const audio = new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" });
        const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000)); // for the company's AI budget
        const { text } = await api<AssistantTranscriptDTO>(`/assistant/transcribe?seconds=${seconds}`, { method: "POST", body: audio, headers: { "Content-Type": audio.type } });
        if (text) onTextRef.current(text);
        else setError("Didn't catch that. Try again a little closer to the mic.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Voice input failed. Please type instead.");
      } finally {
        setState("idle");
      }
    };
    keep.current = true;
    recorder.current = rec;
    rec.start();
    startedAt = Date.now();
    setSeconds(0);
    setState("recording");
  }, []);

  const stop = useCallback(() => recorder.current?.state === "recording" && recorder.current.stop(), []);
  const cancel = useCallback(() => {
    keep.current = false;
    stop();
  }, [stop]);

  useEffect(() => {
    if (state !== "recording") return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);
  useEffect(() => {
    if (seconds >= ASSISTANT_AUDIO_MAX_SECONDS) stop();
  }, [seconds, stop]);
  useEffect(() => cancel, [cancel]); // closing the panel drops an unfinished recording

  return { state, seconds, error, clearError: () => setError(null), start, stop, cancel };
}
