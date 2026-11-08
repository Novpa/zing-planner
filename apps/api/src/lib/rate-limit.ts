import { HttpError } from "./http";

/**
 * Simple sliding-window limiter kept in memory (per API instance).
 * Good enough to protect a paid API from runaway clicks; use Redis if you need a global limit.
 */
export function createRateLimiter({ limit, windowMs, message }: { limit: number; windowMs: number; message: string }) {
  const hits = new Map<string, number[]>();
  return {
    check(key: string) {
      const now = Date.now();
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) throw new HttpError(429, message, "rate_limited");
      recent.push(now);
      hits.set(key, recent);
    },
    reset: () => hits.clear(),
  };
}
