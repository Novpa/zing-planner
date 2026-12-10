"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";
import { AlertTriangle, Bell, BellOff, CalendarDays, CheckCircle2, ExternalLink, HardDrive, Loader2, RefreshCw, X } from "lucide-react";
import type { IntegrationsStatusDTO, UpdateProfileInput } from "@orbit/shared";
import { useFeature } from "@/lib/company";
import { connectGoogle, useDisconnectGoogle, useDriveNotes, useIntegrations, useSyncDriveNotes, useSyncGoogle } from "@/lib/integrations";
import { REMINDER_LEAD_OPTIONS } from "@orbit/shared";
import { useMe, useUpdateMe } from "@/lib/auth";
import { useDevicePush, usePushStatus, useRemoveDevice, useSendTestPush } from "@/lib/push";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { TEXT_SIZES, useTextSize } from "@/lib/text-size";
import { confirmDialog } from "@/lib/confirm";
import { Avatar, Button, Input, Label, Switch } from "@/components/ui";
import { SettingsSkeleton } from "@/components/skeletons";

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

/** System notifications (Web Push) for this browser, plus every device of yours that has them on. */
function DeviceNotifications() {
  const { data: status } = usePushStatus();
  const { state, endpoint, enable, disable } = useDevicePush();
  const test = useSendTestPush();
  const remove = useRemoveDevice();
  if (status && !status.enabled) return null; // server has no push keys yet

  const thisDevice = status?.devices.find((d) => d.endpoint === endpoint);

  return (
    <Card title="Phone & laptop notifications" description="Reminders, mentions, new tasks and incoming calls pop up on this device, even when Zing Planner is closed.">
      <Row
        label="This device"
        hint={
          state === "on"
            ? "On. You'll get notifications here."
            : state === "off"
              ? "Off. Turn it on to get reminders here."
              : state === "blocked"
                ? "Blocked in this browser's settings."
                : state === "ios-install"
                  ? "On iPhone and iPad, add Zing Planner to your Home Screen first."
                  : state === "unsupported"
                    ? "This browser can't show notifications."
                    : "Checking…"
        }
      >
        <div className="flex flex-wrap gap-2">
          {state === "off" && (
            <Button onClick={() => enable.mutate()} disabled={enable.isPending}>
              <Bell className="size-4" /> {enable.isPending ? "Turning on…" : "Turn on"}
            </Button>
          )}
          {state === "on" && (
            <>
              <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
                {test.isSuccess ? "Sent ✓" : "Send a test"}
              </Button>
              <Button variant="ghost" onClick={() => disable.mutate()} disabled={disable.isPending}>
                <BellOff className="size-4" /> Turn off
              </Button>
            </>
          )}
        </div>
      </Row>

      {state === "ios-install" && (
        <div className="px-5 py-3.5 text-sm">
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>
              In Safari, tap <b className="text-foreground">Share</b> (the square with an arrow) → <b className="text-foreground">Add to Home Screen</b>.
            </li>
            <li>Open Zing Planner from the new icon on your Home Screen and sign in.</li>
            <li>
              Come back here (Settings) and tap <b className="text-foreground">Turn on</b>. Needs iOS 16.4 or newer.
            </li>
          </ol>
        </div>
      )}
      {state === "blocked" && (
        <p className="px-5 py-3.5 text-sm text-muted">
          Click the icon at the left of the address bar (🔒 or ⓘ) → <b className="text-foreground">Notifications</b> → <b className="text-foreground">Allow</b>, then reload this page.
          On a Mac, also check System Settings → Notifications → your browser.
        </p>
      )}

      {!!status?.devices.length && (
        <div className="px-5 py-3.5">
          <p className="mb-2 text-sm font-medium">Your devices</p>
          <ul className="space-y-1.5">
            {status.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {d.label ?? "Device"}
                  {thisDevice?.id === d.id && <span className="ml-1.5 text-xs text-accent">(this one)</span>}
                  <span className="ml-2 text-xs text-muted">
                    {d.lastSuccessAt ? `last notified ${formatDistanceToNowStrict(new Date(d.lastSuccessAt))} ago` : `added ${formatDistanceToNowStrict(new Date(d.createdAt))} ago`}
                  </span>
                </span>
                <button onClick={() => remove.mutate(d.id)} className="rounded p-1.5 text-muted hover:bg-foreground/5 hover:text-danger" aria-label={`Remove ${d.label ?? "device"}`}>
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

const selectClass = "h-9 rounded-lg border border-border bg-surface px-2 text-sm";

/** Google Calendar connection. Shows the result of Google's redirect back here (?google=connected|error). */
function Integrations() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { data, isLoading } = useIntegrations();
  const sync = useSyncGoogle();
  const disconnect = useDisconnectGoogle();
  const notesOn = useFeature("notes");
  const [connecting, setConnecting] = useState(false);
  const [notice] = useState(() => {
    const result = params.get("google");
    if (result === "connected") return { ok: true, text: "Google Calendar connected. Your meetings are being imported." };
    if (result === "drive") return { ok: true, text: "Your notes are being copied to Google Drive, in the “Zing Planner notes” folder." };
    if (result === "error") return { ok: false, text: params.get("reason") ?? "Couldn't connect Google Calendar." };
    return null;
  });
  useEffect(() => {
    if (params.get("google")) router.replace(pathname, { scroll: false }); // don't show it again on refresh
  }, [params, pathname, router]);

  const g = data?.google;
  return (
    <Card title="Integrations" description="Connect your calendar so meetings and Zing Planner blocks stay in sync both ways.">
      {notice && (
        <p role="status" className={cn("mx-5 mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-sm", notice.ok ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-danger/10 text-danger")}>
          {notice.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
          {notice.text}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-4 px-5 py-4">
        <CalendarDays className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Google Calendar</p>
          {isLoading || !g ? (
            <p className="text-xs text-muted">Checking…</p>
          ) : !g.configured ? (
            <p className="text-xs text-muted">Not available yet: an admin needs to add Google OAuth credentials to the server.</p>
          ) : !g.connected ? (
            <p className="text-xs text-muted">Meetings from Google appear in Zing Planner, and blocks you plan in Zing Planner appear in Google.</p>
          ) : (
            <div className="space-y-1 text-xs text-muted">
              <p>
                Connected as <span className="font-medium text-foreground">{g.email}</span>
                {g.lastSyncedAt && <> · synced {formatDistanceToNowStrict(new Date(g.lastSyncedAt), { addSuffix: true })}</>}
              </p>
              <p>{g.realtime ? "Changes in Google show up within seconds." : "Zing Planner checks Google for changes every couple of minutes."} Meetings from Google are edited in Google.</p>
              {g.status === "error" && (
                <p className="flex items-start gap-1.5 text-danger">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden /> {g.lastError ?? "The last sync failed."}
                </p>
              )}
            </div>
          )}
        </div>
        {g?.configured && (
          <div className="flex shrink-0 gap-2">
            {g.connected ? (
              <>
                {g.status === "error" && g.lastError?.includes("Reconnect") ? (
                  <Button onClick={() => (setConnecting(true), connectGoogle().catch(() => setConnecting(false)))} disabled={connecting}>
                    Reconnect
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}>
                    {sync.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Sync now
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className="text-muted hover:text-danger"
                  disabled={disconnect.isPending}
                  onClick={async () => (await confirmDialog({ title: "Disconnect Google Calendar?", message: "Imported meetings will be removed from Zing Planner. Your Zing Planner blocks stay.", confirmLabel: "Disconnect", danger: true })) && disconnect.mutate()}
                >
                  Disconnect
                </Button>
              </>
            ) : (
              <Button onClick={() => (setConnecting(true), connectGoogle().catch(() => setConnecting(false)))} disabled={connecting}>
                {connecting && <Loader2 className="size-4 animate-spin" />} Connect
              </Button>
            )}
          </div>
        )}
      </div>
      {g?.connected && notesOn && <DriveNotes drive={g.drive} />}
    </Card>
  );
}

/** One-way copy of your notes into your own Google Drive, as Google Docs. */
function DriveNotes({ drive }: { drive: IntegrationsStatusDTO["google"]["drive"] }) {
  const toggle = useDriveNotes();
  const syncNow = useSyncDriveNotes();
  return (
    <div className="border-t border-border px-5 py-4">
      <div className="flex items-start gap-4">
        <HardDrive className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Copy my notes to Google Drive</p>
          <p className="text-xs text-muted">
            Every note you can see, as a Google Doc in a “Zing Planner notes” folder in your Drive, updated about a minute after changes. Zing Planner stays the original: edit notes
            here. Private spaces only reach their members&apos; Drives. Zing Planner can only touch the files it creates.
          </p>
          {drive.enabled && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              {drive.folderUrl && (
                <a href={drive.folderUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                  Open folder <ExternalLink className="size-3" />
                </a>
              )}
              <span>{drive.syncedAt ? `Updated ${formatDistanceToNowStrict(new Date(drive.syncedAt), { addSuffix: true })}` : "First copy in progress…"}</span>
              <button onClick={() => syncNow.mutate()} disabled={syncNow.isPending} className="inline-flex items-center gap-1 hover:text-foreground disabled:opacity-60">
                {syncNow.isPending ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} Update now
              </button>
            </div>
          )}
          {drive.error && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-danger">
              <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden /> {drive.error}
            </p>
          )}
        </div>
        <Switch checked={drive.enabled} onChange={(on) => toggle.mutate(on)} label="Copy my notes to Google Drive" />
      </div>
      {!drive.granted && !drive.enabled && <p className="mt-2 pl-9 text-xs text-muted">Turning it on asks Google once for permission to create files in your Drive.</p>}
    </div>
  );
}

/** Per device: a phone may want Large while a big monitor stays at Default. */
function TextSizeCard() {
  const [size, setSize] = useTextSize();
  return (
    <Card title="Display" description="Text size on this device. Your other phones and computers keep their own.">
      <div role="radiogroup" aria-label="Text size" className="grid grid-cols-4 gap-2 px-5 py-4">
        {TEXT_SIZES.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={size === t.id}
            onClick={() => setSize(t.id)}
            className={cn(
              "flex flex-col items-center justify-end gap-1 rounded-lg border px-1 py-2.5 transition-colors",
              size === t.id ? "border-accent bg-accent/5 text-accent" : "border-border hover:bg-foreground/5",
            )}
          >
            {/* Each preview at its own size, whatever is chosen now. */}
            <span aria-hidden className="font-semibold leading-none" style={{ fontSize: `${1.125 * t.scale}rem` }}>
              Aa
            </span>
            <span className="text-xs">{t.label}</span>
          </button>
        ))}
      </div>
      <p className="px-5 py-3 text-sm text-muted">The quick brown fox jumps over the lazy dog. This is how text in Zing Planner looks.</p>
    </Card>
  );
}

export default function SettingsPage() {
  const { data: me } = useMe();
  const update = useUpdateMe();
  // Settings save as soon as they change, so confirm each one.
  const save = (patch: UpdateProfileInput, onSuccess?: () => void) => update.mutate(patch, { onSuccess: () => (toast.success("Settings saved"), onSuccess?.()) });
  const [name, setName] = useState<string | null>(null);
  const timezones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  if (!me) return <SettingsSkeleton />;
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
              if (nameDraft.trim() && nameDraft !== me.name) save({ name: nameDraft.trim() }, () => setName(null));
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
              <Button variant="ghost" className="h-8 px-2 text-xs text-accent" onClick={() => save({ timezone: browserTz })}>
                Use {browserTz}
              </Button>
            )}
            <select value={me.timezone} onChange={(e) => save({ timezone: e.target.value })} className={cn(selectClass, "max-w-56")} aria-label="Time zone">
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

      <TextSizeCard />

      <Card title="Notifications" description="You'll always see notifications in the bell. Choose what else reaches you.">
        <Row label="Reminders" hint="Before calendar blocks and tasks with a due time.">
          <select
            value={me.reminderLeadMin}
            onChange={(e) => save({ reminderLeadMin: Number(e.target.value) })}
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
          <Switch label="Email notifications" checked={me.emailNotifications} onChange={(v) => save({ emailNotifications: v })} />
        </Row>
        <Row label="Morning summary" hint="A daily email around 8am with what's due, overdue, and on your calendar.">
          <Switch label="Morning summary" checked={me.dailyDigest} onChange={(v) => save({ dailyDigest: v })} />
        </Row>
      </Card>
      <DeviceNotifications />
      {me?.company.features.includes("google") && <Integrations />}
    </div>
  );
}
