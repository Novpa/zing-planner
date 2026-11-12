"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FolderKanban, Lock, Plus } from "lucide-react";
import type { SpaceDTO } from "@orbit/shared";
import { spaceCounts, useSpaces } from "@/lib/spaces";
import { useUsers } from "@/lib/users";
import { Avatar, Button, EmptyState } from "@/components/ui";
import { ItemDialog } from "@/components/spaces/item-dialog";
import { ProgressRing } from "@/components/spaces/ui";

function SpaceCard({ space }: { space: SpaceDTO }) {
  const { data: users = [] } = useUsers();
  const { lists, open, done } = spaceCounts(space);
  const total = open + done;
  const members = space.isPrivate ? users.filter((u) => space.memberIds.includes(u.id)) : [];
  return (
    <Link
      href={`/spaces/${space.id}`}
      className="group relative flex min-h-36 flex-col overflow-hidden rounded-2xl border border-border bg-surface p-5 transition-all hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-accent"
      style={{ background: `linear-gradient(135deg, ${space.color}26, transparent 55%)` }}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl text-3xl" style={{ background: `${space.color}22` }} aria-hidden>
          {space.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-lg font-semibold leading-tight">
            <span className="truncate">{space.name}</span>
            {space.isPrivate && <Lock className="size-4 shrink-0 text-muted" aria-label="Private" />}
          </p>
          <p className="text-sm text-muted">
            {lists} list{lists === 1 ? "" : "s"} · {space.folders.length} folder{space.folders.length === 1 ? "" : "s"}
          </p>
        </div>
      </div>
      <div className="mt-auto flex items-center gap-3 pt-4">
        <ProgressRing value={total ? done / total : null} size={26} stroke={3} color={space.color} />
        <span className="text-sm text-muted">{total ? `${open} to do · ${Math.round((done / total) * 100)}% done` : "No tasks yet"}</span>
        {members.length > 0 && (
          <span className="ml-auto flex -space-x-1.5" aria-label={`Members: ${members.map((m) => m.name).join(", ")}`}>
            {members.slice(0, 4).map((m) => (
              <span key={m.id} className="rounded-full ring-2 ring-surface">
                <Avatar name={m.name} color={m.avatarColor} size={22} />
              </span>
            ))}
            {members.length > 4 && <span className="grid size-[22px] place-items-center rounded-full bg-foreground/10 text-[10px] ring-2 ring-surface">+{members.length - 4}</span>}
          </span>
        )}
      </div>
    </Link>
  );
}

export default function SpacesPage() {
  const { data: spaces, isLoading } = useSpaces();
  const [creating, setCreating] = useState(false);
  const router = useRouter();

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold">Spaces</h1>
          <p className="text-sm text-muted">Spaces hold folders and lists; lists hold tasks. Three levels, never deeper.</p>
        </div>
        <Button onClick={() => setCreating(true)} className="h-11 md:h-9">
          <Plus className="size-4" /> New space
        </Button>
      </div>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-36 animate-pulse rounded-2xl bg-foreground/[0.04]" />
          ))}
        </div>
      ) : spaces?.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {spaces.map((s) => (
            <SpaceCard key={s.id} space={s} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<FolderKanban className="size-8" />} title="No spaces yet">
          Create one for each area of work, like 📣 Marketing or 🛠 Product.
        </EmptyState>
      )}

      {creating && <ItemDialog state={{ kind: "space", mode: "create" }} onClose={() => setCreating(false)} onSaved={(id) => router.push(`/spaces/${id}`)} />}
    </div>
  );
}
