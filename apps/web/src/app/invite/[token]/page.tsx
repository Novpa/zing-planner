"use client";

import { use, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AppLogo } from "@/components/brand";
import { api } from "@/lib/api";
import { Button, Input, Label } from "@/components/ui";

/** Setting up a new account, or (with ?reset=1) choosing a new password from a reset email. Same link, same API. */
export default function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ reset?: string }> }) {
  const { token } = use(params);
  const reset = use(searchParams).reset === "1";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const accept = useMutation({
    mutationFn: () => api("/auth/accept-invite", { method: "POST", json: { token, password } }),
    meta: { errorToast: false }, // shown under the form
    onSuccess: () => (window.location.href = "/"),
  });
  const mismatch = confirm.length > 0 && confirm !== password;

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2">
          <AppLogo className="size-9 text-accent" />
          <h1 className="text-xl font-semibold">{reset ? "Choose a new password" : "Welcome to Zing Planner"}</h1>
          <p className="text-sm text-muted">{reset ? "You'll be signed out on your other devices." : "Choose a password to finish setting up your account."}</p>
        </div>
        <form
          className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mismatch) accept.mutate();
          }}
        >
          <div>
            <Label htmlFor="password">{reset ? "New password" : "Password"}</Label>
            <Input id="password" type="password" autoComplete="new-password" required minLength={8} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="confirm">Confirm password</Label>
            <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          {mismatch && <p className="text-sm text-danger">Passwords don&apos;t match</p>}
          {accept.error && <p className="text-sm text-danger">{accept.error.message}</p>}
          <Button type="submit" className="w-full" disabled={accept.isPending || mismatch}>
            {reset ? "Set password and sign in" : "Create account"}
          </Button>
        </form>
      </div>
    </main>
  );
}
