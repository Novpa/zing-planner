"use client";

import { format, isToday, isYesterday } from "date-fns";
import { CalendarCheck2, X } from "lucide-react";
import type { TimeSuggestionDTO } from "@orbit/shared";
import { formatMinutes } from "@/lib/quick-add";
import { useDismissSuggestion, useLogTime, useTimeSuggestions } from "@/lib/time";
import { Button } from "@/components/ui";
import { useFeature } from "@/lib/company";

function when(s: TimeSuggestionDTO) {
  const start = new Date(s.startAt);
  const day = isToday(start) ? "" : isYesterday(start) ? "Yesterday " : format(start, "EEE ");
  const t = (d: Date) => format(d, d.getMinutes() ? "h:mm" : "h") + format(d, "aaa");
  return `${day}${t(start)} – ${t(new Date(s.endAt))}`;
}

/** Nothing at all when the company has time tracking off. */
export function TimeSuggestionsCard() {
  return useFeature("time") ? <TimeSuggestionsCardInner /> : null;
}

/** "You had X on your calendar — log it?" One click turns a finished block into a time entry. */
function TimeSuggestionsCardInner() {
  const { data: suggestions = [] } = useTimeSuggestions();
  const log = useLogTime();
  const dismiss = useDismissSuggestion();
  if (!suggestions.length) return null;

  const logOne = (s: TimeSuggestionDTO) => log.mutate({ eventId: s.eventId, startedAt: new Date(s.startAt), endedAt: new Date(s.endAt) });

  return (
    <section className="mb-5 rounded-xl border border-accent/30 bg-accent/5 p-3">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <CalendarCheck2 className="size-4 text-accent" /> Log time from your calendar?
        </h2>
        {suggestions.length > 1 && (
          <Button variant="ghost" className="h-7 px-2 text-xs text-accent" onClick={() => suggestions.forEach(logOne)}>
            Log all ({formatMinutes(suggestions.reduce((m, s) => m + s.durationMin, 0))})
          </Button>
        )}
      </div>
      <ul className="space-y-1">
        {suggestions.slice(0, 5).map((s) => (
          <li key={s.eventId} className="flex items-center gap-3 rounded-lg bg-surface px-3 py-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: s.task?.project?.color ?? "var(--accent)" }} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">{s.title}</p>
              <p className="text-xs text-muted">
                {when(s)} · {formatMinutes(s.durationMin)}
              </p>
            </div>
            <Button variant="outline" className="h-7 px-2.5 text-xs" onClick={() => logOne(s)}>
              Log
            </Button>
            <button onClick={() => dismiss.mutate(s.eventId)} className="rounded p-1 text-muted hover:text-foreground" aria-label={`Dismiss ${s.title}`}>
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {suggestions.length > 5 && <p className="mt-2 px-1 text-xs text-muted">+{suggestions.length - 5} more from the past week</p>}
    </section>
  );
}
