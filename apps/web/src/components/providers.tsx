"use client";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";
import { ConfirmHost } from "./confirm-host";
import { Toaster } from "./toaster";

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: {
      /** Shown when it worked; only for results you can't already see on screen (an email sent, settings saved). */
      successToast?: string | ((data: unknown, variables: unknown) => string);
      /** false when the screen shows the error itself, next to the form (sign-in, set password). */
      errorToast?: false;
    };
  }
}

/** Every failed change gets a toast; 401s are left to the sign-in redirect in lib/api.ts. */
const mutationCache = new MutationCache({
  onError: (err, _vars, _ctx, mutation) => {
    if (mutation.meta?.errorToast === false) return;
    if (err instanceof ApiError && err.status === 401) return;
    if (err instanceof DOMException && err.name === "AbortError") return;
    toast.error(err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.");
  },
  onSuccess: (data, vars, _ctx, mutation) => {
    const text = mutation.meta?.successToast;
    if (text) toast.success(typeof text === "function" ? text(data, vars) : text);
  },
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        mutationCache,
        defaultOptions: {
          queries: {
            staleTime: 30 * 1000,
            refetchOnWindowFocus: true,
            retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster />
      <ConfirmHost />
    </QueryClientProvider>
  );
}
