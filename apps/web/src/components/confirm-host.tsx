"use client";

import { useEffect, useId, useState } from "react";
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
  const answer = (a: boolean | string | null) => {
    current.resolve(a);
    setQueue((q) => q.slice(1));
  };
  return <Request key={current.id} request={current} answer={answer} />;
}

function Request({ request: r, answer }: { request: ConfirmRequest; answer: (a: boolean | string | null) => void }) {
  const [picked, setPicked] = useState(r.choices?.[0]?.value ?? "");
  const name = useId();
  return (
    <Modal title={r.title} onClose={() => answer(r.choices ? null : false)} className="max-w-md">
      <div className="px-4 pb-4 pt-2">
        {r.message && <p className="whitespace-pre-line text-sm text-muted">{r.message}</p>}
        {r.choices && (
          <fieldset className="mt-2 space-y-1">
            <legend className="sr-only">{r.title}</legend>
            {r.choices.map((c, i) => (
              <label key={c.value} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-sm hover:bg-foreground/[0.04]">
                <input
                  type="radio"
                  name={name}
                  className="size-4 accent-[var(--accent)]"
                  checked={picked === c.value}
                  onChange={() => setPicked(c.value)}
                  {...(i === 0 && { "data-autofocus": true })}
                />
                {c.label}
              </label>
            ))}
          </fieldset>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => answer(r.choices ? null : false)} {...(r.danger && { "data-autofocus": true })}>
            {r.cancelLabel ?? "Cancel"}
          </Button>
          <Button
            onClick={() => answer(r.choices ? picked : true)}
            className={cn(r.danger && "bg-danger text-white")}
            {...(!r.danger && !r.choices && { "data-autofocus": true })}
          >
            {r.confirmLabel ?? "OK"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
