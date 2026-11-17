"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ChevronRight, Plus } from "lucide-react";
import { FEATURE_KEYS, FEATURES, type Feature } from "@orbit/shared";
import { useCompanies, useCreateCompany } from "@/lib/platform";
import { Button, EmptyState, Input, Label } from "@/components/ui";
import { Modal } from "@/components/modal";
import { PersonRowSkeleton } from "@/components/skeletons";
import { CompanyBadge } from "@/components/platform/company-badge";

const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

function NewCompanyDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const create = useCreateCompany();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState<string | null>(null); // null: follows the name
  const [seats, setSeats] = useState("");
  const [features, setFeatures] = useState<Feature[]>([...FEATURE_KEYS]);
  const shortName = slug ?? slugify(name);

  return (
    <Modal title="New company" onClose={onClose}>
      <form
        className="space-y-5 px-5 pb-5 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(
            { name: name.trim(), slug: shortName, features, maxSeats: seats ? Number(seats) : null },
            { onSuccess: (company) => router.push(`/platform/${company.id}`) },
          );
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="company-name">Name</Label>
            <Input id="company-name" required autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="company-slug">Short name</Label>
            <Input id="company-slug" required maxLength={40} value={shortName} onChange={(e) => setSlug(e.target.value)} aria-describedby="company-slug-hint" />
            <p id="company-slug-hint" className="mt-1 text-xs text-muted">
              Lowercase letters, numbers and dashes.
            </p>
          </div>
        </div>
        <div className="sm:w-1/2">
          <Label htmlFor="company-seats">Seats</Label>
          <Input id="company-seats" type="number" min={1} placeholder="Unlimited" value={seats} onChange={(e) => setSeats(e.target.value)} />
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Features</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {FEATURE_KEYS.map((f) => (
              <label key={f} className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-accent"
                  checked={features.includes(f)}
                  onChange={(e) => setFeatures((cur) => (e.target.checked ? [...cur, f] : cur.filter((x) => x !== f)))}
                />
                <span>
                  {FEATURES[f].label}
                  <span className="block text-xs text-muted">{FEATURES[f].description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {create.error && <p className="text-sm text-danger">{create.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending || !name.trim() || !shortName}>
            Create company
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function PlatformPage() {
  const { data: companies, isLoading } = useCompanies();
  const [creating, setCreating] = useState(false);

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Companies</h1>
        <Button className="h-11 md:h-9" onClick={() => setCreating(true)}>
          <Plus className="size-4" /> New company
        </Button>
      </div>
      <p className="mb-6 text-sm text-muted">You set up each company: its profile, features, seats and first admins. What they put in Orbit stays private to their members.</p>

      {!isLoading && !companies?.length && (
        <EmptyState icon={<Building2 className="size-6" />} title="No companies yet">
          Create one, then invite its admin.
        </EmptyState>
      )}
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {isLoading && Array.from({ length: 3 }, (_, i) => <PersonRowSkeleton key={i} i={i} />)}
        {companies?.map((c) => (
          <li key={c.id}>
            <Link href={`/platform/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-foreground/5">
              <CompanyBadge company={c} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate text-sm font-medium">
                  {c.name}
                  {c.status === "SUSPENDED" && <span className="rounded-full bg-danger/10 px-2 text-[11px] font-medium text-danger">Paused</span>}
                </p>
                <p className="truncate text-xs text-muted">
                  {c.activeUsers} {c.activeUsers === 1 ? "person" : "people"}
                  {c.pendingInvites > 0 && ` · ${c.pendingInvites} invited`}
                  {c.maxSeats !== null && ` · ${c.activeUsers + c.pendingInvites}/${c.maxSeats} seats`}
                </p>
              </div>
              <span className="hidden text-xs text-muted sm:block">
                {c.features.length}/{FEATURE_KEYS.length} features
              </span>
              <ChevronRight className="size-4 text-muted" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {creating && <NewCompanyDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
