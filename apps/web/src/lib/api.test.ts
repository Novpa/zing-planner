import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";

/** Answers by path; records every call. */
function fakeFetch(answers: Record<string, (() => Response | Promise<Response>)[]>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.replace("/api/v1", "");
      calls.push(path);
      const next = answers[path]?.shift();
      if (!next) throw new Error(`unexpected ${path}`);
      return next();
    }),
  );
  return calls;
}
const status = (code: number, body: unknown = {}) => () => new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
const offline = () => Promise.reject(new TypeError("Failed to fetch"));

afterEach(() => vi.unstubAllGlobals());

describe("api session refresh", () => {
  it("refreshes an expired access token and retries", async () => {
    const calls = fakeFetch({ "/tasks": [status(401), status(200, { ok: 1 })], "/auth/refresh": [status(200)] });
    expect(await api("/tasks")).toEqual({ ok: 1 });
    expect(calls).toEqual(["/tasks", "/auth/refresh", "/tasks"]);
  });

  it("keeps the session when the refresh can't get through (no signal, server restarting)", async () => {
    vi.stubGlobal("window", { location: { href: "/", pathname: "/" } });
    for (const failure of [offline, status(502), status(503)]) {
      const calls = fakeFetch({ "/tasks": [status(401)], "/auth/refresh": [failure] });
      await expect(api("/tasks")).rejects.toMatchObject({ status: 503, code: "unavailable" } satisfies Partial<ApiError>);
      expect(calls).not.toContain("/auth/logout");
    }
    expect((window as unknown as { location: { href: string } }).location.href).toBe("/");
  });

  it("signs out only when the API says the session is over", async () => {
    vi.stubGlobal("window", { location: { href: "/", pathname: "/calendar" } });
    const calls = fakeFetch({ "/tasks": [status(401)], "/auth/refresh": [status(401)], "/auth/logout": [status(204)] });
    await expect(api("/tasks")).rejects.toMatchObject({ status: 401 });
    expect(calls).toEqual(["/tasks", "/auth/refresh", "/auth/logout"]);
    expect((window as unknown as { location: { href: string } }).location.href).toBe("/login?next=%2Fcalendar");
  });
});
