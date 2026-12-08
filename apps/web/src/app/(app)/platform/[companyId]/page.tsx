"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ChevronLeft, ImageUp, KeyRound, Mail, Pause, Play, Trash2, UserPlus } from "lucide-react";
import { FEATURE_KEYS, FEATURES, type AiUsageMonthDTO, type PlatformCompanyDTO } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { useCompanyLogo, useInviteAdmin, usePlatformCompany, useResendInvite, useSendPasswordReset, useUpdateCompany } from "@/lib/platform";
import { Button, Input, Label, Switch } from "@/components/ui";
import { SettingsSkeleton } from "@/components/skeletons";
import { CompanyBadge } from "@/components/platform/company-badge";
import { CopyLink } from "@/components/platform/copy-link";

function Card({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-5 py-3.5">
        <h2 className="font-medium">{title}</h2>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

function Profile({ company }: { company: PlatformCompanyDTO }) {
  const update = useUpdateCompany(company.id);
  const { upload, remove } = useCompanyLogo(company.id);
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(company.name);
  const [color, setColor] = useState(company.color);
  const [timezone, setTimezone] = useState(company.timezone);
  const timezones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  const dirty = name.trim() !== company.name || color !== company.color || timezone !== company.timezone;
  const error = update.error ?? upload.error ?? remove.error;

  return (
    <Card title="Profile">
      <div className="flex flex-wrap items-center gap-4 px-5 py-4">
        <CompanyBadge company={{ ...company, name: name || company.name, color }} size={56} />
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload.mutate(file);
              e.target.value = "";
            }}
          />
          <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={upload.isPending}>
            <ImageUp className="size-4" /> {company.logoUrl ? "Change logo" : "Upload logo"}
          </Button>
          {company.logoUrl && (
            <Button variant="ghost" className="text-muted hover:text-danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
              <Trash2 className="size-4" /> Remove
            </Button>
          )}
        </div>
        <p className="w-full text-xs text-muted">PNG, JPEG, GIF or WebP, up to 1 MB. Shown at the top of everyone&apos;s sidebar.</p>
      </div>
      <form
        className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ name: name.trim(), color, timezone });
        }}
      >
        <div>
          <Label htmlFor="company-name">Name</Label>
          <Input id="company-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="company-color">Colour</Label>
          <input
            id="company-color"
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="h-9 w-16 cursor-pointer rounded-lg border border-border bg-surface px-1"
          />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="company-tz">Time zone for new members</Label>
          <select id="company-tz" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm">
            {!timezones.includes(timezone) && <option value={timezone}>{timezone}</option>}
            {timezones.map((tz) => (
              <option key={tz} value={tz}>
                {tz.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-end gap-3 sm:col-span-2">
          {error && <p className="mr-auto text-sm text-danger">{error.message}</p>}
          <Button type="submit" disabled={!dirty || !name.trim() || update.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Features({ company }: { company: PlatformCompanyDTO }) {
  const update = useUpdateCompany(company.id);
  return (
    <Card title="Features" description="Switched off, a feature disappears for everyone in the company. Their data is kept and comes back when you switch it on.">
      {FEATURE_KEYS.map((f) => {
        const on = company.features.includes(f);
        return (
          <div key={f} className="flex items-center justify-between gap-3 px-5 py-3.5">
            <div className="min-w-0">
              <p className="text-sm font-medium">{FEATURES[f].label}</p>
              <p className="text-xs text-muted">{FEATURES[f].description}</p>
            </div>
            <Switch
              label={FEATURES[f].label}
              checked={on}
              onChange={(next) => update.mutate({ features: next ? [...company.features, f] : company.features.filter((x) => x !== f) })}
            />
          </div>
        );
      })}
      {update.error && <p className="px-5 py-3 text-sm text-danger">{update.error.message}</p>}
    </Card>
  );
}

function Seats({ company }: { company: PlatformCompanyDTO }) {
  const update = useUpdateCompany(company.id);
  const [seats, setSeats] = useState(company.maxSeats?.toString() ?? "");
  const value = seats ? Number(seats) : null;
  return (
    <Card title="Seats" description="People in the company plus open invites. Leave empty for no limit.">
      <form
        className="flex flex-wrap items-end gap-3 px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ maxSeats: value });
        }}
      >
        <div className="w-40">
          <Label htmlFor="company-seats">Seat limit</Label>
          <Input id="company-seats" type="number" min={1} placeholder="Unlimited" value={seats} onChange={(e) => setSeats(e.target.value)} />
        </div>
        <p className="pb-2 text-sm text-muted">
          {company.activeUsers + company.pendingInvites} in use ({company.activeUsers} joined, {company.pendingInvites} invited)
        </p>
        <Button type="submit" className="ml-auto" disabled={value === company.maxSeats || update.isPending}>
          Save
        </Button>
        {update.error && <p className="w-full text-sm text-danger">{update.error.message}</p>}
      </form>
    </Card>
  );
}

const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`;
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });

/** Zing's OpenAI spend this month and before (calendar months, UTC), and the monthly limit. */
function AiUsage({ company, usage }: { company: PlatformCompanyDTO; usage: AiUsageMonthDTO[] }) {
  const update = useUpdateCompany(company.id);
  const [budget, setBudget] = useState(company.aiBudgetUsd?.toString() ?? "");
  const value = budget ? Number(budget) : null;
  const [current, ...earlier] = usage;
  const limit = company.aiBudgetUsd;
  const share = limit ? Math.min(1, current.costUsd / limit) : 0;
  return (
    <Card title="AI usage" description="What Zing costs this company at OpenAI, estimated from published prices. At the limit Zing pauses until the 1st; from 80% admins are warned and the stronger model is off.">
      <div className="space-y-3 px-5 py-4">
        <div className="flex items-baseline gap-2">
          <p className="text-2xl font-semibold tabular-nums">{usd(current.costUsd)}</p>
          <p className="text-sm text-muted">
            {limit ? `of ${usd(limit)} this month` : "this month, no limit"} · {current.questions} questions · {current.recordings} voice messages
          </p>
        </div>
        {limit && (
          <div className="h-2 overflow-hidden rounded-full bg-foreground/10" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={current.costUsd} aria-label="Share of the monthly AI budget used">
            <div className={cn("h-full rounded-full", share >= 1 ? "bg-danger" : share >= 0.8 ? "bg-amber-500" : "bg-accent")} style={{ width: `${share * 100}%` }} />
          </div>
        )}
        {current.models.length > 0 && (
          <p className="text-xs text-muted">{current.models.map((m) => `${m.model} ${usd(m.costUsd)}`).join(" · ")}</p>
        )}
        <ul className="divide-y divide-border text-sm">
          {earlier.map((m) => (
            <li key={m.month} className="flex justify-between py-1.5">
              <span className="text-muted">{monthName(m.month)}</span>
              <span className="tabular-nums">{usd(m.costUsd)}</span>
            </li>
          ))}
        </ul>
      </div>
      <form
        className="flex flex-wrap items-end gap-3 border-t border-border px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ aiBudgetUsd: value });
        }}
      >
        <div className="w-40">
          <Label htmlFor="company-ai-budget">Monthly limit (USD)</Label>
          <Input id="company-ai-budget" type="number" min={1} step="any" placeholder="No limit" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </div>
        <Button type="submit" className="ml-auto" disabled={value === limit || update.isPending}>
          Save
        </Button>
        {update.error && <p className="w-full text-sm text-danger">{update.error.message}</p>}
      </form>
    </Card>
  );
}

function Admins({ companyId, admins }: { companyId: string; admins: { id: string; name: string; email: string; pending: boolean; active: boolean }[] }) {
  const invite = useInviteAdmin(companyId);
  const resend = useResendInvite(companyId);
  const [form, setForm] = useState({ name: "", email: "" });
  const reset = useSendPasswordReset();
  const sent = invite.data?.inviteUrl ?? resend.data?.inviteUrl;
  const link = reset.data ? { url: reset.data.url, label: `Reset sent to ${reset.data.name}. Link:` } : sent ? { url: sent, label: "Invite emailed. Link:" } : null;

  return (
    <Card title="Admins" description="They manage the company in Zing Planner and invite its members.">
      {admins.map((a) => (
        <div key={a.id} className="flex items-center gap-3 px-5 py-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 truncate text-sm font-medium">
              {a.name}
              {a.pending && <span className="rounded-full bg-foreground/10 px-2 text-[11px] font-medium text-muted">Invited</span>}
              {!a.active && <span className="rounded-full bg-danger/10 px-2 text-[11px] font-medium text-danger">Deactivated</span>}
            </p>
            <p className="truncate text-xs text-muted">{a.email}</p>
          </div>
          {a.pending ? (
            <Button variant="outline" className="h-8" onClick={() => (reset.reset(), resend.mutate(a.id))} disabled={resend.isPending}>
              <Mail className="size-3.5" /> Send new link
            </Button>
          ) : (
            a.active && (
              <Button variant="outline" className="h-8" onClick={() => reset.mutate(a.email)} disabled={reset.isPending}>
                <KeyRound className="size-3.5" /> Reset password
              </Button>
            )
          )}
        </div>
      ))}
      <form
        className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate(form, { onSuccess: () => setForm({ name: "", email: "" }) });
        }}
      >
        <div>
          <Label htmlFor="admin-name">Name</Label>
          <Input id="admin-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="admin-email">Email</Label>
          <Input id="admin-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <Button type="submit" disabled={invite.isPending}>
          <UserPlus className="size-4" /> Invite admin
        </Button>
        {(invite.error ?? resend.error ?? reset.error) && <p className="text-sm text-danger sm:col-span-3">{(invite.error ?? resend.error ?? reset.error)!.message}</p>}
        {link && (
          <div className="sm:col-span-3">
            <CopyLink url={link.url} label={link.label} />
          </div>
        )}
      </form>
    </Card>
  );
}

function Access({ company }: { company: PlatformCompanyDTO }) {
  const { data: me } = useMe();
  const update = useUpdateCompany(company.id);
  const paused = company.status === "SUSPENDED";
  const own = me?.company.id === company.id;
  return (
    <Card title="Access">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <p className="text-sm font-medium">{paused ? "Paused" : "Active"}</p>
          <p className="text-xs text-muted">
            {own
              ? "This is your own company, so it can't be paused from here."
              : paused
                ? "Nobody in this company can sign in. Their data is kept."
                : "Pausing signs everyone out at once and stops new sign-ins. Nothing is deleted."}
          </p>
        </div>
        {!own &&
          (paused ? (
            <Button onClick={() => update.mutate({ status: "ACTIVE" })} disabled={update.isPending}>
              <Play className="size-4" /> Resume
            </Button>
          ) : (
            <Button
              variant="outline"
              className="text-danger"
              disabled={update.isPending}
              onClick={() => confirm(`Pause ${company.name}? Everyone in it is signed out now and can't sign in until you resume it.`) && update.mutate({ status: "SUSPENDED" })}
            >
              <Pause className="size-4" /> Pause company
            </Button>
          ))}
        {update.error && <p className="w-full text-sm text-danger">{update.error.message}</p>}
      </div>
    </Card>
  );
}

export default function PlatformCompanyPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const { data, error } = usePlatformCompany(companyId);

  if (error) return <p className="text-sm text-danger">{error.message}</p>;
  if (!data) return <SettingsSkeleton />;
  const { company, admins, aiUsage } = data;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href="/platform" className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ChevronLeft className="size-4" /> Companies
      </Link>
      <div className="flex items-center gap-3">
        <CompanyBadge company={company} size={44} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold">{company.name}</h1>
          <p className="text-sm text-muted">
            {company.slug} · {company.activeUsers} {company.activeUsers === 1 ? "person" : "people"}
            {company.status === "SUSPENDED" && " · paused"}
          </p>
        </div>
      </div>
      {/* Keyed by the saved values, so the forms start over after a save or a change made elsewhere. */}
      <Profile key={`${company.name}|${company.color}|${company.timezone}`} company={company} />
      <Features company={company} />
      <Seats key={company.maxSeats ?? "none"} company={company} />
      <AiUsage key={company.aiBudgetUsd ?? "none"} company={company} usage={aiUsage} />
      <Admins companyId={company.id} admins={admins} />
      <Access company={company} />
    </div>
  );
}
