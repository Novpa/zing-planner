"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { MAX_PLANNER_SPACES, PLANNER_TEMPLATES, type PlannerDTO, type PlannerTemplate } from "@orbit/shared";
import { useSpaces } from "@/lib/spaces";
import { useCreatePlanner, useUpdatePlanner } from "@/lib/planners";
import { cn } from "@/lib/cn";
import { Button, Input, Label } from "@/components/ui";
import { Modal } from "@/components/modal";

/** Tick the spaces to show, in the order ticked (that's the calendar order). */
function SpacePicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { data: spaces = [], isLoading } = useSpaces();
  const full = value.length >= MAX_PLANNER_SPACES;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Spaces</legend>
      <p className="mb-2 text-xs text-muted">Each space gets its own calendar, shown in the order you pick them. Up to {MAX_PLANNER_SPACES}.</p>
      <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-1">
        {isLoading && Array.from({ length: 3 }, (_, i) => <div key={i} className="h-9 animate-pulse rounded-md bg-foreground/5" />)}
        {spaces.map((s) => {
          const order = value.indexOf(s.id);
          const checked = order >= 0;
          return (
            <label
              key={s.id}
              className={cn(
                "flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-foreground/[0.04]",
                !checked && full && "cursor-not-allowed opacity-50",
              )}
            >
              <input type="checkbox" className="peer sr-only" checked={checked} disabled={!checked && full} onChange={() => toggle(s.id)} />
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded border text-xs font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
                  checked ? "border-transparent text-white" : "border-border",
                )}
                style={checked ? { background: s.color } : undefined}
                aria-hidden
              >
                {checked ? order + 1 : null}
              </span>
              <span aria-hidden>{s.emoji}</span>
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.isPrivate && <Lock className="size-3.5 text-muted" aria-label="Private" />}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function NewPlannerDialog({ template, onClose }: { template: PlannerTemplate; onClose: () => void }) {
  const router = useRouter();
  const create = useCreatePlanner();
  const [name, setName] = useState("");
  const [spaceIds, setSpaceIds] = useState<string[]>([]);
  const nameId = useId();
  const valid = !!name.trim() && spaceIds.length > 0;

  return (
    <Modal title={`New planner · ${PLANNER_TEMPLATES[template].label}`} onClose={onClose} className="max-w-md">
      <form
        className="space-y-5 px-5 pb-5 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          create.mutate({ name: name.trim(), template, spaceIds }, { onSuccess: (p) => router.push(`/templates/${p.id}`) });
        }}
      >
        <div>
          <Label htmlFor={nameId}>Name</Label>
          <Input id={nameId} data-autofocus placeholder="e.g. Studio schedule" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <SpacePicker value={spaceIds} onChange={setSpaceIds} />
        <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || create.isPending}>
            {create.isPending ? "Creating…" : spaceIds.length ? `Create with ${spaceIds.length} calendar${spaceIds.length === 1 ? "" : "s"}` : "Pick a space"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function EditSpacesDialog({ planner, onClose }: { planner: PlannerDTO; onClose: () => void }) {
  const update = useUpdatePlanner();
  const [spaceIds, setSpaceIds] = useState(planner.spaces.map((s) => s.id));
  const same = spaceIds.join() === planner.spaces.map((s) => s.id).join();

  return (
    <Modal title="Spaces in this planner" onClose={onClose} className="max-w-md">
      <form
        className="space-y-5 px-5 pb-5 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (spaceIds.length) update.mutate({ id: planner.id, patch: { spaceIds } }, { onSuccess: onClose });
        }}
      >
        <SpacePicker value={spaceIds} onChange={setSpaceIds} />
        <p className="text-xs text-muted">Removing a space only takes its calendar off this planner. Its blocks stay with the space.</p>
        <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!spaceIds.length || same || update.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
