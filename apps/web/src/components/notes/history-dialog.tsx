"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { format, isToday, isYesterday } from "date-fns";
import { diffWords } from "diff";
import { ArrowLeft, History, Loader2, RotateCcw } from "lucide-react";
import type { NoteVersionDTO } from "@orbit/shared";
import { confirmDialog } from "@/lib/confirm";
import { toast } from "@/lib/toast";
import { useNoteVersion, useNoteVersions, useRestoreVersion, versionLabel } from "@/lib/note-versions";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";
import { Modal } from "@/components/modal";

const VersionPreview = dynamic(() => import("./version-preview"), {
  ssr: false,
  loading: () => <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted" />,
});

const dayLabel = (d: Date) => (isToday(d) ? "Today" : isYesterday(d) ? "Yesterday" : format(d, "EEEE d MMMM yyyy"));

function groupByDay(versions: NoteVersionDTO[]) {
  const groups: { day: string; items: NoteVersionDTO[] }[] = [];
  for (const v of versions) {
    const day = dayLabel(new Date(v.createdAt));
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(v);
  }
  return groups;
}

/** Word-by-word changes from `before` to `after`: removed text struck through in red, added text in green. */
function Changes({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWords(before, after), [before, after]);
  if (!parts.some((p) => p.added || p.removed)) return <p className="py-6 text-center text-sm text-muted">No differences in the text.</p>;
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed">
      {parts.map((p, i) => (
        <span
          key={i}
          className={cn(p.added && "rounded-sm bg-good/15 text-good", p.removed && "rounded-sm bg-danger/10 text-danger line-through")}
        >
          {p.value}
        </span>
      ))}
    </p>
  );
}

/**
 * A note's History: every saved version (about every 10 minutes of editing, and around restores and
 * Zing's updates), to read, compare with the note now, or put back.
 */
export function HistoryDialog({ noteId, onClose }: { noteId: string; onClose: () => void }) {
  const { data: versions, isLoading } = useNoteVersions(noteId);
  const [picked, setPicked] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const { data: version } = useNoteVersion(noteId, picked);
  const restore = useRestoreVersion(noteId);

  const putBack = async () => {
    if (!version) return;
    const yes = await confirmDialog({
      title: "Restore this version?",
      message: `The note goes back to how it was on ${format(new Date(version.createdAt), "d MMM yyyy, HH:mm")}. What it says now is saved in History first, so you can switch back.`,
      confirmLabel: "Restore",
    });
    if (!yes) return;
    restore.mutate(version.id, {
      onSuccess: () => {
        toast.success("Version restored");
        onClose();
      },
      onError: (e) => toast.error(e.message),
    });
  };

  return (
    <Modal title="History" onClose={onClose} className="max-w-4xl">
      <div className="grid max-h-[75vh] min-h-[50vh] grid-cols-1 md:grid-cols-[17rem_1fr]">
        <div className={cn("overflow-y-auto border-border px-2 pb-4 md:border-r", picked && "max-md:hidden")}>
          {isLoading && <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted" />}
          {versions?.length === 0 && (
            <p className="px-2 py-10 text-center text-sm text-muted">
              <History className="mx-auto mb-2 size-6" />
              No versions yet. One is saved about every 10 minutes while people edit, and when the last person leaves the note.
            </p>
          )}
          {versions &&
            groupByDay(versions).map((g) => (
              <section key={g.day} className="mt-2">
                <h3 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-muted">{g.day}</h3>
                {g.items.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => setPicked(v.id)}
                    aria-current={picked === v.id}
                    className={cn("block w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-foreground/5", picked === v.id && "bg-accent/10")}
                  >
                    <span className="font-medium tabular-nums">{format(new Date(v.createdAt), "HH:mm")}</span>
                    <span className={cn("ml-2", v.reason === "zing" || v.reason === "before-zing" ? "text-accent" : "text-muted")}>{versionLabel(v)}</span>
                    {v.preview && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{v.preview}</span>}
                  </button>
                ))}
              </section>
            ))}
        </div>

        <div className={cn("flex min-w-0 flex-col", !picked && "max-md:hidden")}>
          {!picked ? (
            <p className="m-auto px-6 text-center text-sm text-muted">Pick a version to see it.</p>
          ) : !version ? (
            <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted" />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 pb-3">
                <button onClick={() => setPicked(null)} className="rounded-md p-1 text-muted hover:bg-foreground/5 md:hidden" aria-label="Back to versions">
                  <ArrowLeft className="size-4" />
                </button>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate font-medium">{version.title || "Untitled"}</p>
                  <p className="text-xs text-muted">
                    {format(new Date(version.createdAt), "d MMM yyyy, HH:mm")} · {versionLabel(version)}
                  </p>
                </div>
                <div role="tablist" className="flex rounded-lg bg-foreground/[0.06] p-0.5 text-xs">
                  {(
                    [
                      [false, "This version"],
                      [true, "Compare with now"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={label}
                      role="tab"
                      aria-selected={compare === value}
                      onClick={() => setCompare(value)}
                      className={cn("rounded-md px-2 py-1", compare === value ? "bg-surface font-medium shadow-sm" : "text-muted")}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <Button className="h-8" onClick={() => void putBack()} disabled={restore.isPending}>
                  <RotateCcw className="size-4" /> Restore
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                {compare ? (
                  <>
                    <p className="mb-3 text-xs text-muted">
                      <span className="rounded-sm bg-danger/10 px-1 text-danger line-through">Struck out</span> is in this version but not in the note now;{" "}
                      <span className="rounded-sm bg-good/15 px-1 text-good">green</span> was added since.
                    </p>
                    <Changes before={version.text} after={version.currentText} />
                  </>
                ) : (
                  <div className="md:-ml-[54px]">
                    <VersionPreview key={version.id} ydoc={version.ydoc} />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
