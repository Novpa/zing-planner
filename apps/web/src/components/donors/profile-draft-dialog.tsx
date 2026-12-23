"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { useApplyProfile, useDraftProfile } from "@/lib/donors";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui";
import { Modal } from "@/components/modal";
import { NoteChecklist } from "./note-pickers";

/** "Fill with Zing": pick the organisation's own documents, read Zing's draft, edit it, then save it to the profile. */
export function ProfileDraftDialog({ profileNoteId, onClose }: { profileNoteId: string; onClose: () => void }) {
  const [noteIds, setNoteIds] = useState<string[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const write = useDraftProfile();
  const apply = useApplyProfile();

  return (
    <Modal title="Fill the profile with Zing" onClose={onClose} className="max-w-2xl">
      <div className="space-y-4 px-4 pb-4 pt-1">
        {draft === null ? (
          <>
            <p className="text-sm text-muted">
              Pick notes that describe your organisation (a mission page, an annual report, a strategy document). Zing drafts the profile from what they say, and you check it before
              anything is saved.
            </p>
            <NoteChecklist value={noteIds} onChange={setNoteIds} skip={[profileNoteId]} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                disabled={!noteIds.length || write.isPending}
                onClick={() => write.mutate(noteIds, { onSuccess: setDraft, onError: (e) => toast.error(e.message) })}
              >
                {write.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {write.isPending ? "Drafting…" : "Draft it"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">Check and edit Zing&apos;s draft. Headings start with #. What the profile says now is kept in its History.</p>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Profile draft"
              className="h-[50vh] w-full resize-y rounded-lg border border-border bg-surface p-3 font-mono text-sm focus:border-accent focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Back
              </Button>
              <Button
                disabled={!draft.trim() || apply.isPending}
                onClick={() =>
                  apply.mutate(draft, {
                    onSuccess: () => {
                      toast.success("Profile saved");
                      onClose();
                    },
                    onError: (e) => toast.error(e.message),
                  })
                }
              >
                Save to profile
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
