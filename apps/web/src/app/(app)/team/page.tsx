"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, UserMinus, UserPlus } from "lucide-react";
import { ROLES, type InviteUserInput, type PublicUser, type Role } from "@orbit/shared";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { Avatar, Button, Input, Label } from "@/components/ui";

function useUsers() {
  return useQuery({ queryKey: ["users"], queryFn: () => api<{ users: PublicUser[] }>("/users").then((r) => r.users) });
}

function InviteForm() {
  const qc = useQueryClient();
  const [form, setForm] = useState<InviteUserInput>({ email: "", name: "", role: "MEMBER" });
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const invite = useMutation({
    mutationFn: () => api<{ inviteUrl: string }>("/users/invite", { method: "POST", json: form }),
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
      {invite.error && <p className="mt-3 text-sm text-danger">{invite.error.message}</p>}
      {link && (
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-accent/10 p-3 text-sm">
          <span className="shrink-0 font-medium">Invite link:</span>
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

export default function TeamPage() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: users, isLoading } = useUsers();
  const isAdmin = me?.role === "ADMIN";

  const setRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => api(`/users/${id}/role`, { method: "PATCH", json: { role } }),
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
    onSettled: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-6 text-2xl font-semibold">Team</h1>
      {isAdmin && <InviteForm />}
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {isLoading &&
          Array.from({ length: 3 }, (_, i) => <div key={i} className="h-16 animate-pulse bg-foreground/[0.03]" />)}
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
                onClick={() => confirm(`Deactivate ${u.name}? They will be signed out immediately.`) && deactivate.mutate(u.id)}
              >
                <UserMinus className="size-4" />
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
