"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Small helper for filter state that lives in the URL (shareable, survives refresh). */
export function useUrlState<T extends string>(key: string, fallback: T): [T, (value: T) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const value = (params.get(key) as T | null) ?? fallback;

  const set = useCallback(
    (next: T) => {
      const p = new URLSearchParams(params);
      if (next === fallback || next === "") p.delete(key);
      else p.set(key, next);
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [fallback, key, params, pathname, router],
  );
  return [value, set];
}
