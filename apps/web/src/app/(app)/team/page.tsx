"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { ROLES, type InviteUserInput, type PublicUser, type Role } from "@orbit/shared";
import { api } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { Avatar, Button, Input, Label } from "@/components/ui";
import { PersonRowSkeleton } from "@/components/skeletons";

function InviteForm() {
  const qc = useQueryClient();
  const [form, setForm] = useState<InviteUserInput>({ email: "", name: "", role: "MEMBER" });
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const invite = useMutation({
    mutationFn: () => api<{ inviteUrl: string }>("/users/invite", { method: "POST", json: form }),
    meta: { successToast: `Invite emailed to ${form.email}` },
    onSuccess: ({ inviteUrl }) => {
      setLink(inviteUrl);
      setForm({ email: "", name: "", role: "MEMBER" });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
  });

  return (
    <div className="mb-8 rounded-xl border border-border bg-surface p-5">
      <h2 className="mb-4 font-medium">Invite a teammate</h2>
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_140px_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate();
        }}
      >
        <div>
          <Label htmlFor="name">Name</Label>
          <Input id="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="role">Role</Label>
          <RoleSelect id="role" value={form.role} onChange={(role) => setForm({ ...form, role })} />
        </div>
        <Button type="submit" disabled={invite.isPending}>
          <UserPlus className="size-4" /> Invite
        </Button>
      </form>
      {link && (
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-accent/10 p-3 text-sm">
          <span className="shrink-0 font-medium">Invite emailed. Link:</span>
          <code className="min-w-0 flex-1 truncate font-mono text-xs">{link}</code>
          <Button
            variant="outline"
            className="h-7 px-2"
            onClick={() => {
              navigator.clipboard.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </Button>
        </div>
      )}
    </div>
  );
}

function RoleSelect({ id, value, onChange, disabled }: { id?: string; value: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as Role)}
      className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm capitalize disabled:opacity-60"
    >
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {r.toLowerCase()}
        </option>
      ))}
    </select>
  );
}

/** People an admin deactivated: they can't sign in until reactivated (with their old password). */
function Deactivated() {
  const qc = useQueryClient();
  const { data: users } = useQuery({
    queryKey: ["users", "deactivated"],
    queryFn: () => api<{ users: PublicUser[] }>("/users/deactivated").then((r) => r.users),
  });
  const reactivate = useMutation({
    mutationFn: (id: string) => api(`/users/${id}/reactivate`, { method: "POST" }),
    meta: { successToast: "Reactivated: they can sign in again" },
    onSettled: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
  if (!users?.length) return null;

  return (
    <section className="mt-8">
      <h2 className="mb-1 font-medium">Deactivated</h2>
      <p className="mb-3 text-sm text-muted">They can&apos;t sign in. Reactivated, they sign in with their old password again.</p>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {users.map((u) => (
          <div key={u.id} className="flex items-center gap-3 px-4 py-3 opacity-80">
            <Avatar name={u.name} color={u.avatarColor} size={34} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{u.name}</p>
              <p className="truncate text-xs text-muted">{u.email}</p>
            </div>
            <Button variant="outline" className="h-8" onClick={() => reactivate.mutate(u.id)} disabled={reactivate.isPending && reactivate.variables === u.id}>
              <UserCheck className="size-3.5" /> Reactivate
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function TeamPage() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: users, isLoading } = useUsers();
  const isAdmin = me?.role === "ADMIN";

  const setRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => api(`/users/${id}/role`, { method: "PATCH", json: { role } }),
    meta: { successToast: "Role updated" },
    onMutate: async ({ id, role }) => {
      await qc.cancelQueries({ queryKey: ["users"] });
      const prev = qc.getQueryData<PublicUser[]>(["users"]);
      qc.setQueryData<PublicUser[]>(["users"], (list) => list?.map((u) => (u.id === id ? { ...u, role } : u)));
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(["users"], ctx?.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
  const deactivate = useMutation({
    mutationFn: (id: string) => api(`/users/${id}`, { method: "DELETE" }),
    meta: { successToast: "Deactivated and signed out" },
    onSettled: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-6 text-2xl font-semibold">Team</h1>
      {isAdmin && <InviteForm />}
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {isLoading &&
          Array.from({ length: 3 }, (_, i) => <PersonRowSkeleton key={i} i={i} />)}
        {users?.map((u) => (
          <div key={u.id} className="flex items-center gap-3 px-4 py-3">
            <Avatar name={u.name} color={u.avatarColor} size={34} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {u.name} {u.id === me?.id && <span className="text-muted">(you)</span>}
              </p>
              <p className="truncate text-xs text-muted">{u.email}</p>
            </div>
            <div className="w-32">
              <RoleSelect value={u.role} disabled={!isAdmin || u.id === me?.id} onChange={(role) => setRole.mutate({ id: u.id, role })} />
            </div>
            {isAdmin && u.id !== me?.id && (
              <Button
                variant="ghost"
                className="px-2 text-muted hover:text-danger"
                aria-label={`Deactivate ${u.name}`}
                onClick={async () =>
                  (await confirmDialog({ title: `Deactivate ${u.name}?`, message: "They will be signed out immediately. You can reactivate them later.", confirmLabel: "Deactivate", danger: true })) &&
                  deactivate.mutate(u.id)
                }
              >
                <UserMinus className="size-4" />
              </Button>
            )}
          </div>
        ))}
      </div>
      {isAdmin && <Deactivated />}
    </div>
  );
}
