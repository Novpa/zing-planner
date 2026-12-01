import request from "supertest";
import { describe, expect, it } from "vitest";
import { env } from "../src/lib/env";
import { app } from "./helpers";

const preflight = (origin: string) => request(app).options("/api/v1/auth/me").set("Origin", origin).set("Access-Control-Request-Method", "GET");

describe("web addresses", () => {
  it("accept the main address and extra ones (e.g. the old domain), and nothing else", async () => {
    expect(env.webOrigins).toEqual(["http://localhost:3100", "https://old-orbit.vercel.app"]);
    expect((await preflight("http://localhost:3100")).headers["access-control-allow-origin"]).toBe("http://localhost:3100");
    expect((await preflight("https://old-orbit.vercel.app")).headers["access-control-allow-origin"]).toBe("https://old-orbit.vercel.app");
    expect((await preflight("https://evil.example")).headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("send links with the main address only", () => {
    expect(env.webOrigin).toBe("http://localhost:3100");
  });
});
