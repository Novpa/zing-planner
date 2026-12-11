"use client";

import { useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { CalendarRange, LayoutTemplate, MoreHorizontal, Trash2 } from "lucide-react";
import { PLANNER_TEMPLATES, type PlannerDTO, type PlannerTemplate } from "@orbit/shared";
import { useDeletePlanner, usePlanners } from "@/lib/planners";
import { confirmDialog } from "@/lib/confirm";
import { EmptyState } from "@/components/ui";
import { MenuItem, Popover } from "@/components/notes/popover";
import { NewPlannerDialog } from "@/components/templates/planner-dialogs";

const TEMPLATE_ICONS: Record<PlannerTemplate, typeof CalendarRange> = { basic: CalendarRange };

function PlannerRow({ planner }: { planner: PlannerDTO }) {
  const remove = useDeletePlanner();
  return (
    <li className="relative flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 transition-shadow hover:shadow-sm">
      <Link href={`/templates/${planner.id}`} className="min-w-0 flex-1 after:absolute after:inset-0 after:rounded-xl">
        <p className="truncate font-medium">{planner.name}</p>
        <p className="mt-0.5 truncate text-xs text-muted">
          {PLANNER_TEMPLATES[planner.template]?.label ?? planner.template}
          {planner.createdBy && ` · by ${planner.createdBy.name}`} · updated {formatDistanceToNow(new Date(planner.updatedAt), { addSuffix: true })}
        </p>
      </Link>
      <div className="flex shrink-0 -space-x-1" aria-label={planner.spaces.map((s) => s.name).join(", ")}>
        {planner.spaces.map((s) => (
          <span key={s.id} title={s.name} className="flex size-7 items-center justify-center rounded-full border-2 border-surface text-sm" style={{ background: `${s.color}33` }}>
            {s.emoji}
          </span>
        ))}
      </div>
      {planner.canManage && (
        <Popover
          align="right"
          className="relative z-10"
          trigger={({ toggle }) => (
            <button onClick={toggle} className="rounded-md p-1 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label={`More for ${planner.name}`}>
              <MoreHorizontal className="size-4" />
            </button>
          )}
        >
          {(close) => (
            <MenuItem
              icon={Trash2}
              danger
              onClick={async () => {
                close();
                const ok = await confirmDialog({
                  title: `Delete “${planner.name}”?`,
                  message: "The planner goes for everyone. The blocks stay on the spaces' calendars, so other planners showing those spaces keep them.",
                  confirmLabel: "Delete",
                  danger: true,
                });
                if (ok) remove.mutate(planner.id);
              }}
            >
              Delete
            </MenuItem>
          )}
        </Popover>
      )}
    </li>
  );
}

export default function TemplatesPage() {
  const { data: planners = [], isLoading } = usePlanners();
  const [picked, setPicked] = useState<PlannerTemplate | null>(null);

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <h1 className="text-2xl font-semibold">Templates</h1>

      <section>
        <h2 className="mb-3 text-sm font-medium text-muted">Start from a template</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(PLANNER_TEMPLATES) as PlannerTemplate[]).map((t) => {
            const Icon = TEMPLATE_ICONS[t];
            return (
              <button
                key={t}
                onClick={() => setPicked(t)}
                className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4 text-left transition-colors hover:border-accent/60 hover:bg-accent/[0.03]"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                  <Icon className="size-5" />
                </span>
                <span>
                  <span className="block font-medium">{PLANNER_TEMPLATES[t].label}</span>
                  <span className="mt-0.5 block text-sm text-muted">{PLANNER_TEMPLATES[t].description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-muted">Your planners</h2>
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-foreground/5" />
            ))}
          </div>
        ) : planners.length ? (
          <ul className="space-y-2">
            {planners.map((p) => (
              <PlannerRow key={p.id} planner={p} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<LayoutTemplate className="size-8" />} title="No planners yet">
            Pick a template above to make one. Everyone in the spaces you choose will see it.
          </EmptyState>
        )}
      </section>

      {picked && <NewPlannerDialog template={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}
