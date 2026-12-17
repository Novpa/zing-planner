"use client";

import { useState } from "react";
import { isSameDay, setHours, setMinutes, startOfDay } from "date-fns";
import { CalendarPlus } from "lucide-react";
import type { TaskDTO } from "@orbit/shared";
import { useCreateEvent } from "@/lib/events";
import { formatMinutes } from "@/lib/quick-add";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui";
import { Modal } from "@/components/modal";
import { PriorityFlag } from "@/components/tasks/meta";
import { WhenEditor, type When } from "./event-dialog";

/** Where a task lands by default: the next half hour if it's today, 9:00 otherwise, for its estimate. */
function firstSlot(day: Date, minutes: number): When {
  const now = new Date();
  const start = isSameDay(day, now)
    ? new Date(Math.ceil(now.getTime() / (30 * 60_000)) * 30 * 60_000)
    : setMinutes(setHours(startOfDay(day), 9), 0);
  return { start, end: new Date(start.getTime() + minutes * 60_000), allDay: false };
}

/**
 * Unscheduled tasks on phones and tablets, where dragging from the side tray isn't possible: pick a
 * task, check the time, and it's on the calendar. The list stays open for scheduling several.
 */
export function UnscheduledSheet({ tasks, day, onClose }: { tasks: TaskDTO[]; day: Date; onClose: () => void }) {
  const create = useCreateEvent();
  const [open, setOpen] = useState<string | null>(null);
  const [when, setWhen] = useState<When | null>(null);

  const pick = (t: TaskDTO) => {
    setOpen(open === t.id ? null : t.id);
    setWhen(firstSlot(day, t.estimateMin ?? 60));
  };
  const schedule = (t: TaskDTO) => {
    if (!when || when.end <= when.start) return;
    create.mutate({ taskId: t.id, startAt: when.start, endAt: when.end, allDay: when.allDay }, { onSuccess: () => toast.success(`“${t.title}” is on your calendar`) });
    setOpen(null);
  };

  return (
    <Modal title="Unscheduled" onClose={onClose} className="max-w-md">
      <div className="max-h-[70vh] space-y-2 overflow-y-auto px-4 pb-4 pt-1">
        <p className="text-sm text-muted">Open tasks with nothing on the calendar yet. Pick one to give it a time.</p>
        {tasks.length === 0 && <p className="py-8 text-center text-sm text-muted">Everything is scheduled 🎉</p>}
        {tasks.map((t) => (
          <div key={t.id} className="rounded-lg border border-border bg-background" style={{ borderLeft: `3px solid ${t.project?.color ?? "var(--border)"}` }}>
            <button onClick={() => pick(t)} aria-expanded={open === t.id} className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-sm">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2">{t.title}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {formatMinutes(t.estimateMin ?? 60)}
                  {t.project && ` · ${t.project.name}`}
                </p>
              </div>
              <PriorityFlag priority={t.priority} />
              <CalendarPlus className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            </button>
            {open === t.id && when && (
              <div className="space-y-3 border-t border-border px-3 pb-3 pt-2">
                <WhenEditor value={when} onChange={setWhen} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" className="h-8" onClick={() => setOpen(null)}>
                    Cancel
                  </Button>
                  <Button className="h-8" disabled={when.end <= when.start} onClick={() => schedule(t)}>
                    Add to calendar
                  </Button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}
