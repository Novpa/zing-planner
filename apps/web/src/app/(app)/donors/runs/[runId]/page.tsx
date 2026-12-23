"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { format } from "date-fns";
import { diffWords } from "diff";
import { AlertTriangle, ArrowLeft, Check, FileText, Pencil, X } from "lucide-react";
import { donorSummary } from "@orbit/shared";
import { useDecideRun, useDonorRun, useDonors } from "@/lib/donors";
import { confirmDialog } from "@/lib/confirm";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";

/** Markdown to roughly the plain text notes keep, so the proposal compares fairly with the document's text. */
const plain = (md: string) =>
  md
    .replace(/^#+\s*/gm, "")
    .replace(/^\s*([-*]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\n{2,}/g, "\n")
    .trim();

function Changes({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWords(before, after), [before, after]);
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed">
      {parts.map((p, i) => (
        <span key={i} className={cn(p.added && "rounded-sm bg-good/15 text-good", p.removed && "rounded-sm bg-danger/10 text-danger line-through")}>
          {p.value}
        </span>
      ))}
    </p>
  );
}

export default function DonorRunPage() {
  const { runId } = useParams<{ runId: string }>();
  const { data: run, error } = useDonorRun(runId);
  const { data: overview } = useDonors();
  const decide = useDecideRun(runId);
  const [editing, setEditing] = useState<string | null>(null);

  if (error) return <p className="py-16 text-center text-sm text-muted">{error.message}</p>;
  if (!run) return <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-xl bg-foreground/5" />;

  const tableId = overview?.settings?.tableId;
  const pending = run.decision === "pending" && !!run.proposalMarkdown;
  const editedSince = pending && run.baseText !== null && run.currentText !== null && run.baseText !== run.currentText;
  const proposal = editing ?? run.proposalMarkdown ?? "";

  const approve = async () => {
    const yes = await confirmDialog({
      title: "Update the strategy document?",
      message: editedSince
        ? "Someone edited the document since Zing wrote this. Approving replaces those edits; the current text is kept in the note's History, so nothing is lost."
        : "The document gets Zing's update. What it says now is kept in the note's History, so you can always go back.",
      confirmLabel: "Approve and update",
    });
    if (!yes) return;
    decide.mutate(
      { approve: true, markdown: editing ?? undefined },
      { onSuccess: () => (setEditing(null), toast.success("Strategy document updated")), onError: (e) => toast.error(e.message) },
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-16">
      <Link href="/donors" className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="size-4" /> Donor research
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">Research of {format(new Date(run.startedAt), "d MMMM yyyy")}</h1>
        <p className="mt-1 text-sm text-muted">
          {run.status === "running"
            ? "Still running…"
            : donorSummary({ runId: run.id, status: run.status, added: run.added, updated: run.updated, proposal: pending, message: run.error ?? undefined })}
          {run.costUsd > 0 && ` · cost $${run.costUsd.toFixed(2)}`}
        </p>
      </div>

      {run.rows.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted">Funders</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface text-sm">
            {run.rows.map((r) => (
              <li key={r.rowId} className="flex items-center gap-3 px-4 py-2.5">
                <span className={cn("w-16 shrink-0 text-xs font-medium", r.added ? "text-accent" : "text-muted")}>{r.added ? "New" : "Updated"}</span>
                {tableId ? (
                  <Link href={`/tables/${tableId}?row=${r.rowId}`} className="min-w-0 flex-1 truncate hover:underline">
                    {r.name}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {run.proposalMarkdown && (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex-1 font-medium">Suggested strategy update</h2>
            {run.strategyNoteId && (
              <Link href={`/notes/${run.strategyNoteId}`} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground">
                <FileText className="size-4" /> Open the document
              </Link>
            )}
          </div>
          {run.proposalSummary && <p className="text-sm">{run.proposalSummary}</p>}
          {run.decision !== "pending" && (
            <p className="text-sm text-muted">
              {run.decision === "approved" ? "Approved" : "Rejected"}
              {run.decidedBy && ` by ${run.decidedBy.name}`}
              {run.decidedAt && `, ${format(new Date(run.decidedAt), "d MMM yyyy HH:mm")}`}.
            </p>
          )}
          {editedSince && (
            <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> The document changed after Zing wrote this. Approving replaces those edits; they stay in the note&apos;s History.
            </p>
          )}

          {editing !== null ? (
            <textarea
              value={editing}
              onChange={(e) => setEditing(e.target.value)}
              aria-label="Edit the update"
              className="h-[55vh] w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-sm focus:border-accent focus:outline-none"
            />
          ) : (
            <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-border bg-background p-3">
              <p className="mb-2 text-xs text-muted">
                <span className="rounded-sm bg-good/15 px-1 text-good">Green</span> is added, <span className="rounded-sm bg-danger/10 px-1 text-danger line-through">struck out</span> is
                removed, compared with the document {pending ? "now" : "as it was then"}.
              </p>
              <Changes before={(pending ? run.currentText : run.baseText) ?? ""} after={plain(proposal)} />
            </div>
          )}

          {pending && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ approve: false }, { onSuccess: () => toast.info("Kept the document as it is"), onError: (e) => toast.error(e.message) })}
              >
                <X className="size-4" /> Reject
              </Button>
              {editing === null ? (
                <Button variant="outline" onClick={() => setEditing(run.proposalMarkdown)}>
                  <Pencil className="size-4" /> Edit first
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setEditing(null)}>
                  Show changes
                </Button>
              )}
              <Button disabled={decide.isPending || !proposal.trim()} onClick={() => void approve()}>
                <Check className="size-4" /> Approve
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
