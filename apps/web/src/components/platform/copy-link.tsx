"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui";

/** A link that was just emailed, shown so it can also be passed on directly. */
export function CopyLink({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg bg-accent/10 p-3 text-sm">
      <span className="shrink-0 font-medium">{label}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-xs">{url}</code>
      <Button
        variant="outline"
        className="h-7 px-2"
        aria-label="Copy invite link"
        onClick={() => {
          navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </Button>
    </div>
  );
}
