"use client";

import { use, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Orbit } from "lucide-react";
import { api } from "@/lib/api";
import { Button, Input, Label } from "@/components/ui";

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const accept = useMutation({
    mutationFn: () => api("/auth/accept-invite", { method: "POST", json: { token, password } }),
    onSuccess: () => (window.location.href = "/"),
  });
  const mismatch = confirm.length > 0 && confirm !== password;

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2">
          <Orbit className="size-9 text-accent" />
          <h1 className="text-xl font-semibold">Welcome to Orbit</h1>
          <p className="text-sm text-muted">Choose a password to finish setting up your account.</p>
        </div>
        <form
          className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mismatch) accept.mutate();
          }}
        >
          <div>
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" autoComplete="new-password" required minLength={8} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="confirm">Confirm password</Label>
            <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          {mismatch && <p className="text-sm text-danger">Passwords don&apos;t match</p>}
          {accept.error && <p className="text-sm text-danger">{accept.error.message}</p>}
          <Button type="submit" className="w-full" disabled={accept.isPending || mismatch}>
            Create account
          </Button>
        </form>
      </div>
    </main>
  );
}
