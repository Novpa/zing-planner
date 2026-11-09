"use client";

import { useEffect, useRef } from "react";
import type { CallJoinDTO } from "@orbit/shared";

interface JitsiApi {
  addListener(event: string, fn: (payload: never) => void): void;
  dispose(): void;
}
declare global {
  interface Window {
    JitsiMeetExternalAPI?: new (domain: string, options: Record<string, unknown>) => JitsiApi;
  }
}

const scripts = new Map<string, Promise<void>>();
function loadScript(src: string) {
  if (!scripts.has(src)) {
    scripts.set(
      src,
      new Promise<void>((resolve, reject) => {
        const el = document.createElement("script");
        el.src = src;
        el.async = true;
        el.onload = () => resolve();
        el.onerror = () => {
          scripts.delete(src);
          reject(new Error("Couldn't reach the video service"));
        };
        document.head.appendChild(el);
      }),
    );
  }
  return scripts.get(src)!;
}

/** 8x8's own recording, streaming and captions are paid add-ons, so their buttons are left out. */
const TOOLBAR = [
  "microphone",
  "camera",
  "desktop",
  "chat",
  "raisehand",
  "reactions",
  "participants-pane",
  "tileview",
  "select-background",
  "noisesuppression",
  "whiteboard",
  "toggle-camera",
  "videoquality",
  "fullscreen",
  "settings",
  "hangup",
];

export function JitsiRoom({
  join,
  displayName,
  onHangUp,
  onMuteChange,
  onError,
}: {
  join: CallJoinDTO;
  displayName: string;
  onHangUp: () => void;
  onMuteChange: (muted: boolean) => void;
  onError: (message: string) => void;
}) {
  const node = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onHangUp, onMuteChange, onError });
  handlers.current = { onHangUp, onMuteChange, onError };

  useEffect(() => {
    let api: JitsiApi | null = null;
    let disposed = false;
    loadScript(join.scriptUrl)
      .then(() => {
        if (disposed || !node.current || !window.JitsiMeetExternalAPI) return;
        api = new window.JitsiMeetExternalAPI(join.domain, {
          roomName: join.roomName,
          jwt: join.jwt,
          parentNode: node.current,
          width: "100%",
          height: "100%",
          userInfo: { displayName },
          configOverwrite: {
            prejoinConfig: { enabled: true },
            disableDeepLinking: true,
            toolbarButtons: TOOLBAR,
            disableInviteFunctions: true,
          },
        });
        api.addListener("readyToClose", () => handlers.current.onHangUp());
        api.addListener("audioMuteStatusChanged", (e: { muted: boolean }) => handlers.current.onMuteChange(e.muted));
      })
      .catch((err: Error) => handlers.current.onError(err.message));
    return () => {
      disposed = true;
      api?.dispose();
    };
  }, [join, displayName]);

  return <div ref={node} className="h-full w-full bg-black [&>iframe]:block" />;
}
