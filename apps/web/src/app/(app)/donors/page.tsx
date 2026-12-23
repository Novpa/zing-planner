"use client";

import { useState } from "react";
import Link from "next/link";
import { format, formatDistanceToNow } from "date-fns";
import { AlertTriangle, CheckCircle2, ChevronRight, CircleSlash, FileText, HandCoins, Loader2, Play, Sparkles, Table2, XCircle } from "lucide-react";
import {
  DONOR_ORG_TYPE_KEYS,
  DONOR_ORG_TYPES,
  DONOR_WEEKLY_MAX,
  WEEKDAY_NAMES,
  type DonorRunDTO,
  type DonorSettingsDTO,
  type DonorSettingsInput,
} from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useDonors, useRunNow, useSaveDonorSettings, useSetupDonors } from "@/lib/donors";
import { useSpaces } from "@/lib/spaces";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/cn";
import { Button, EmptyState, Input, Label, Switch } from "@/components/ui";
import { NoteChecklist, NoteSelect } from "@/components/donors/note-pickers";
import { ProfileDraftDialog } from "@/components/donors/profile-draft-dialog";

function Setup() {
  const { data: spaces = [] } = useSpaces();
  const [spaceId, setSpaceId] = useState("");
  const setup = useSetupDonors();
  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <h2 className="font-medium">Set up donor research</h2>
      <p className="mt-1 text-sm text-muted">
        Once a week Zing searches the web for organisations that fund work like yours (foundations, grant programmes, company giving, government and international funds), checks their
        contact details against the pages it read, and adds them to a table. With a strategy document, it also suggests updates for an admin to approve.
      </p>
      <p className="mt-3 text-sm text-muted">
        Pick the space for it: Zing makes an <b className="font-medium text-foreground">Organisation profile</b> note (who you are, what you raise money for) and a{" "}
        <b className="font-medium text-foreground">Donor prospects</b> table there.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)} aria-label="Space" className="h-9 min-w-52 rounded-lg border border-border bg-surface px-2 text-sm">
          <option value="">Choose a space…</option>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.emoji} {s.name}
            </option>
          ))}
        </select>
        <Button disabled={!spaceId || setup.isPending} onClick={() => setup.mutate(spaceId, { onError: (e) => toast.error(e.message) })}>
          Set up
        </Button>
      </div>
    </section>
  );
}

const pick = (s: DonorSettingsDTO): DonorSettingsInput => ({
  enabled: s.enabled,
  extraNoteIds: s.extraNoteIds,
  strategyNoteId: s.strategyNoteId,
  orgTypes: s.orgTypes,
  regions: s.regions,
  focus: s.focus,
  grantSize: s.grantSize,
  weeklyLimit: s.weeklyLimit,
  weekday: s.weekday,
  hour: s.hour,
});

function Profile({ settings }: { settings: DonorSettingsDTO }) {
  const [drafting, setDrafting] = useState(false);
  const missing = settings.missingProfile;
  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-medium">Organisation profile</h2>
          <p className="mt-1 text-sm text-muted">
            Zing matches funders against this note: mission, vision, values, programmes, where you work, funding needs, and funders you won&apos;t accept. Your team edits it like any note.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/notes/${settings.profileNoteId}`} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3.5 text-sm font-medium hover:bg-background">
            <FileText className="size-4" /> Open
          </Link>
          <Button variant="outline" onClick={() => setDrafting(true)}>
            <Sparkles className="size-4" /> Fill with Zing
          </Button>
        </div>
      </div>
      {missing.length > 0 ? (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm">
          <AlertTriangle className="size-4 shrink-0" /> Still empty: {missing.join(" and ")}. Research starts once these are filled in.
        </p>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-sm text-good">
          <CheckCircle2 className="size-4" /> Ready for research
        </p>
      )}
      {drafting && <ProfileDraftDialog profileNoteId={settings.profileNoteId} onClose={() => setDrafting(false)} />}
    </section>
  );
}

function SettingsForm({ settings }: { settings: DonorSettingsDTO }) {
  const [form, setForm] = useState<DonorSettingsInput>(() => pick(settings));
  const [regions, setRegions] = useState(settings.regions.join(", "));
  const save = useSaveDonorSettings();
  const set = (patch: Partial<DonorSettingsInput>) => setForm((f) => ({ ...f, ...patch }));
  const submit = (patch: Partial<DonorSettingsInput> = {}) => {
    const input = {
      ...form,
      ...patch,
      regions: regions
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean),
    };
    save.mutate(input, {
      onSuccess: () => {
        set(patch);
        toast.success(input.enabled ? "Saved: research runs weekly" : "Saved");
      },
      onError: (e) => toast.error(e.message),
    });
  };

  return (
    <section className="space-y-5 rounded-xl border border-border bg-surface p-5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-medium">Weekly research</h2>
          <p className="mt-0.5 text-sm text-muted">
            {form.enabled && settings.nextRunAt
              ? `Next run ${format(new Date(settings.nextRunAt), "EEEE d MMM, HH:mm")}`
              : "Off. Turn it on once the profile is filled in."}
            {settings.runAs && ` · Zing acts as ${settings.runAs.name}`}
          </p>
        </div>
        <Switch label="Weekly research" checked={form.enabled} onChange={(enabled) => submit({ enabled })} />
      </div>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Kinds of funder</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {DONOR_ORG_TYPE_KEYS.map((t) => (
            <label key={t} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--accent)]"
                checked={form.orgTypes.includes(t)}
                onChange={(e) => set({ orgTypes: e.target.checked ? [...form.orgTypes, t] : form.orgTypes.filter((x) => x !== t) })}
              />
              {DONOR_ORG_TYPES[t]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="d-regions">Funders that give in</Label>
          <Input id="d-regions" value={regions} onChange={(e) => setRegions(e.target.value)} placeholder="e.g. Indonesia, Southeast Asia, worldwide" />
        </div>
        <div>
          <Label htmlFor="d-grant">Grant size you&apos;re looking for</Label>
          <Input id="d-grant" value={form.grantSize} maxLength={100} onChange={(e) => set({ grantSize: e.target.value })} placeholder="e.g. USD 10,000–100,000" />
        </div>
      </div>
      <div>
        <Label htmlFor="d-focus">Anything else to focus on</Label>
        <textarea
          id="d-focus"
          value={form.focus}
          maxLength={1000}
          onChange={(e) => set({ focus: e.target.value })}
          rows={2}
          placeholder="e.g. multi-year funding for libraries; funders open to first-time applicants"
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="d-limit">Funders per week</Label>
          <Input
            id="d-limit"
            type="number"
            min={5}
            max={DONOR_WEEKLY_MAX}
            value={form.weeklyLimit}
            onChange={(e) => set({ weeklyLimit: Math.min(DONOR_WEEKLY_MAX, Math.max(5, Number(e.target.value) || 5)) })}
          />
        </div>
        <div>
          <Label htmlFor="d-day">Day</Label>
          <select id="d-day" value={form.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
            {WEEKDAY_NAMES.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="d-hour">Time</Label>
          <select id="d-hour" value={form.hour} onChange={(e) => set({ hour: Number(e.target.value) })} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <Label htmlFor="d-strategy">Strategy document</Label>
        <NoteSelect
          id="d-strategy"
          value={form.strategyNoteId}
          onChange={(strategyNoteId) => set({ strategyNoteId })}
          skip={[settings.profileNoteId]}
          none="None: research only, no strategy updates"
        />
        <p className="mt-1 text-xs text-muted">After each run Zing may suggest an update. Nothing changes until an admin approves it, and every version is kept in the note&apos;s History.</p>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium">More notes for Zing to read</p>
        <NoteChecklist value={form.extraNoteIds} onChange={(extraNoteIds) => set({ extraNoteIds })} skip={[settings.profileNoteId]} />
      </div>

      <div className="flex justify-end">
        <Button disabled={save.isPending || !form.orgTypes.length} onClick={() => submit()}>
          Save
        </Button>
      </div>
    </section>
  );
}

const STATUS: Record<DonorRunDTO["status"], { icon: typeof Play; label: string; className: string }> = {
  running: { icon: Loader2, label: "Running…", className: "text-muted [&>svg]:animate-spin" },
  done: { icon: CheckCircle2, label: "Done", className: "text-good" },
  failed: { icon: XCircle, label: "Failed", className: "text-danger" },
  skipped: { icon: CircleSlash, label: "Skipped", className: "text-muted" },
};

function Runs({ runs, settings }: { runs: DonorRunDTO[]; settings: DonorSettingsDTO }) {
  const runNow = useRunNow();
  const running = runs.some((r) => r.status === "running");
  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="flex-1 text-sm font-medium text-muted">Runs</h2>
        <Link href={`/tables/${settings.tableId}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted hover:bg-foreground/5 hover:text-foreground">
          <Table2 className="size-4" /> Donor prospects
        </Link>
        <Button
          variant="outline"
          className="h-8"
          disabled={running || runNow.isPending || settings.missingProfile.length > 0}
          onClick={() => runNow.mutate(undefined, { onSuccess: () => toast.info("Research started. It takes a few minutes."), onError: (e) => toast.error(e.message) })}
        >
          <Play className="size-4" /> Run now
        </Button>
      </div>
      {runs.length === 0 ? (
        <EmptyState icon={<HandCoins className="size-8" />} title="No runs yet">
          The first one runs on the day and time you picked, or press Run now.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {runs.map((r) => {
            const s = STATUS[r.status];
            return (
              <li key={r.id}>
                <Link href={`/donors/runs/${r.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-foreground/[0.03]">
                  <span className={cn("flex w-24 shrink-0 items-center gap-1.5", s.className)}>
                    <s.icon className="size-4" /> {s.label}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{format(new Date(r.startedAt), "EEE d MMM yyyy, HH:mm")}</span>
                    <span className="block truncate text-xs text-muted">
                      {r.status === "done" ? `${r.added} new, ${r.updated} updated` : (r.error ?? formatDistanceToNow(new Date(r.startedAt), { addSuffix: true }))}
                      {r.costUsd > 0 && ` · $${r.costUsd.toFixed(2)}`}
                    </span>
                  </span>
                  {r.decision === "pending" && <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">Strategy update to review</span>}
                  {r.decision === "approved" && <span className="shrink-0 text-xs text-muted">Update approved</span>}
                  {r.decision === "rejected" && <span className="shrink-0 text-xs text-muted">Update rejected</span>}
                  <ChevronRight className="size-4 shrink-0 text-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function DonorsPage() {
  const { data: me } = useMe();
  const { data, isLoading } = useDonors();

  if (me && me.role !== "ADMIN") {
    return (
      <EmptyState icon={<HandCoins className="size-8" />} title="Donor research is for admins">
        The Donor prospects table and the profile are ordinary notes and tables in your spaces.
      </EmptyState>
    );
  }
  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-16">
      <div>
        <h1 className="text-2xl font-semibold">Donor research</h1>
        <p className="mt-1 text-sm text-muted">Funders that match your mission, found weekly by Zing. Organisations only, with every contact detail linked to where it was found.</p>
      </div>
      {isLoading || !data ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-foreground/5" />
          ))}
        </div>
      ) : !data.settings ? (
        <Setup />
      ) : (
        <>
          <Profile settings={data.settings} />
          <SettingsForm key={data.settings.profileNoteId} settings={data.settings} />
          <Runs runs={data.runs} settings={data.settings} />
        </>
      )}
    </div>
  );
}
