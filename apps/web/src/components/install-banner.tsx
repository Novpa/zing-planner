"use client";

import { Share, SquarePlus, X } from "lucide-react";
import { useInstallOffer } from "@/lib/pwa";
import { Button } from "./ui";

/** Phones only: invites people to put Zing Planner on their Home Screen, where it opens like an app and can send notifications. */
export function InstallBanner() {
  const { mode, install, dismiss } = useInstallOffer();
  if (!mode) return null;
  return (
    <div role="region" aria-label="Install Zing Planner" className="flex items-start gap-3 border-b border-border bg-accent/5 px-4 py-3 md:hidden">
      <SquarePlus className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">Get the Zing Planner app</p>
        {mode === "ios" ? (
          <p className="mt-0.5 text-muted">
            Tap <Share className="inline size-4 align-text-bottom text-accent" aria-label="Share" /> then <b className="font-medium text-foreground">Add to Home Screen</b>. Zing Planner opens full screen and can
            send you notifications.
          </p>
        ) : (
          <p className="mt-0.5 text-muted">Add Zing Planner to your home screen: it opens full screen, like an app.</p>
        )}
      </div>
      {mode === "prompt" && (
        <Button className="h-9 shrink-0 px-3 text-sm" onClick={() => void install()}>
          Install
        </Button>
      )}
      <button onClick={dismiss} className="-mr-1.5 shrink-0 rounded-md p-1.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label="Not now">
        <X className="size-4" />
      </button>
    </div>
  );
}
