"use client";

import { useEffect, useState } from "react";
import { setConfirmHost, type ConfirmRequest } from "@/lib/confirm";
import { Modal } from "./modal";
import { Button } from "./ui";
import { cn } from "@/lib/cn";

/** Shows confirmDialog() requests one at a time. */
export function ConfirmHost() {
  const [queue, setQueue] = useState<ConfirmRequest[]>([]);
  useEffect(() => {
    setConfirmHost((r) => setQueue((q) => [...q, r]));
    return () => setConfirmHost(null);
  }, []);

  const current = queue[0];
  if (!current) return null;
  const answer = (ok: boolean) => {
    current.resolve(ok);
    setQueue((q) => q.slice(1));
  };
  return (
    <Modal key={current.id} title={current.title} onClose={() => answer(false)} className="max-w-md">
      <div className="px-4 pb-4 pt-2">
        {current.message && <p className="whitespace-pre-line text-sm text-muted">{current.message}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => answer(false)} {...(current.danger && { "data-autofocus": true })}>
            {current.cancelLabel ?? "Cancel"}
          </Button>
          <Button onClick={() => answer(true)} className={cn(current.danger && "bg-danger text-white")} {...(!current.danger && { "data-autofocus": true })}>
            {current.confirmLabel ?? "OK"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
