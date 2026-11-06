"use client";

import { useMemo, useState } from "react";
import { REMINDER_LEAD_OPTIONS } from "@orbit/shared";
import { useMe, useUpdateMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { Avatar, Button, Input, Label } from "@/components/ui";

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

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn("relative h-6 w-10 shrink-0 rounded-full transition-colors", checked ? "bg-accent" : "bg-foreground/15")}
    >
      <span className={cn("absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

const selectClass = "h-9 rounded-lg border border-border bg-surface px-2 text-sm";

export default function SettingsPage() {
  const { data: me } = useMe();
  const update = useUpdateMe();
  const [name, setName] = useState<string | null>(null);
  const timezones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  if (!me) return <div className="mx-auto h-64 max-w-2xl animate-pulse rounded-xl bg-foreground/[0.04]" />;
  const nameDraft = name ?? me.name;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <Card title="Profile">
        <div className="flex items-end gap-4 px-5 py-4">
          <Avatar name={nameDraft || me.name} color={me.avatarColor} size={44} />
          <form
            className="flex flex-1 items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (nameDraft.trim() && nameDraft !== me.name) update.mutate({ name: nameDraft.trim() }, { onSuccess: () => setName(null) });
            }}
          >
            <div className="flex-1">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={nameDraft} onChange={(e) => setName(e.target.value)} />
            </div>
            <Button type="submit" variant="outline" disabled={!nameDraft.trim() || nameDraft === me.name}>
              Save
            </Button>
          </form>
        </div>
        <Row label="Email" hint="Ask an admin to change your email.">
          <span className="text-sm text-muted">{me.email}</span>
        </Row>
        <Row label="Time zone" hint="Used for reminders and your morning summary.">
          <div className="flex items-center gap-2">
            {browserTz !== me.timezone && (
              <Button variant="ghost" className="h-8 px-2 text-xs text-accent" onClick={() => update.mutate({ timezone: browserTz })}>
                Use {browserTz}
              </Button>
            )}
            <select value={me.timezone} onChange={(e) => update.mutate({ timezone: e.target.value })} className={cn(selectClass, "max-w-56")} aria-label="Time zone">
              {!timezones.includes(me.timezone) && <option value={me.timezone}>{me.timezone}</option>}
              {timezones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
        </Row>
      </Card>

      <Card title="Notifications" description="You'll always see notifications in the bell. Choose what else reaches you.">
        <Row label="Reminders" hint="Before calendar blocks and tasks with a due time.">
          <select
            value={me.reminderLeadMin}
            onChange={(e) => update.mutate({ reminderLeadMin: Number(e.target.value) })}
            className={selectClass}
            aria-label="Reminder time"
          >
            {REMINDER_LEAD_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {m === 0 ? "Off" : m === 60 ? "1 hour before" : `${m} minutes before`}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Email notifications" hint="Reminders and new assignments, also sent to your inbox.">
          <Toggle label="Email notifications" checked={me.emailNotifications} onChange={(v) => update.mutate({ emailNotifications: v })} />
        </Row>
        <Row label="Morning summary" hint="A daily email around 8am with what's due, overdue, and on your calendar.">
          <Toggle label="Morning summary" checked={me.dailyDigest} onChange={(v) => update.mutate({ dailyDigest: v })} />
        </Row>
      </Card>
      {update.error && <p className="text-sm text-danger">{update.error.message}</p>}
    </div>
  );
}
