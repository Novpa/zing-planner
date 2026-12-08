import { prisma } from "../src/lib/prisma";
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, createUser, resetDb, signedIn, TEST_COMPANY } from "./helpers";
import { forgetCompany } from "../src/services/companies.service";

function refreshCookie(res: request.Response) {
  const cookies = res.headers["set-cookie"] as unknown as string[];
  return cookies.find((c) => c.startsWith("orbit_rt="))!.split(";")[0];
}

beforeEach(resetDb);

describe("auth", () => {
  it("logs in, reads /me, and rejects bad passwords", async () => {
    await createUser("a@x.io");
    const agent = request.agent(app);

    await agent.post("/api/v1/auth/login").send({ email: "a@x.io", password: "wrongpass1" }).expect(401);
    await agent.post("/api/v1/auth/login").send({ email: "A@x.io", password: "password123" }).expect(200);

    const me = await agent.get("/api/v1/auth/me").expect(200);
    expect(me.body.user.email).toBe("a@x.io");
    expect(me.body.user.passwordHash).toBeUndefined();
  });

  it("rotates refresh tokens and revokes everything on reuse", async () => {
    await createUser("a@x.io");
    const login = await request(app).post("/api/v1/auth/login").send({ email: "a@x.io", password: "password123" });
    const oldRefresh = refreshCookie(login);

    const refreshed = await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(200);
    const newRefresh = refreshCookie(refreshed);

    // Moments later, the same old token again (another tab waking up together): still let through.
    await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(200);

    // Once the newer token has been used, the old one coming back later is treated as theft: it fails and
    // kills the newer sessions too.
    const newest = refreshCookie(await request(app).post("/api/v1/auth/refresh").set("Cookie", newRefresh).expect(200));
    await prisma.refreshToken.updateMany({ where: { replacedById: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(401);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", newest).expect(401);
  });

  it("keeps a phone signed in when the answer to its refresh never arrived", async () => {
    await createUser("a@x.io");
    const login = await request(app).post("/api/v1/auth/login").send({ email: "a@x.io", password: "password123" });
    const oldRefresh = refreshCookie(login);
    // The server rotates the token, but the app was closed before it received the new one…
    const lost = refreshCookie(await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(200));
    await prisma.refreshToken.updateMany({ where: { replacedById: { not: null } }, data: { revokedAt: new Date(Date.now() - 6 * 60 * 60_000) } });

    // …so hours later it tries the old token again: still signed in, and the lost token no longer works.
    const next = refreshCookie(await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(200));
    await request(app).post("/api/v1/auth/refresh").set("Cookie", next).expect(200);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", lost).expect(401);
  });

  it("keeps sessions for 30 days from the last refresh", async () => {
    await createUser("a@x.io");
    const login = await request(app).post("/api/v1/auth/login").send({ email: "a@x.io", password: "password123" });
    const cookies = login.headers["set-cookie"] as unknown as string[];
    expect(cookies.find((c) => c.startsWith("orbit_rt="))).toMatch(/Max-Age=2592000/);
    expect(cookies.find((c) => c.startsWith("orbit_session="))).toMatch(/Max-Age=2592000/);
  });

  it("doesn't let a just-rotated token back in after logging out", async () => {
    await createUser("a@x.io");
    const login = await request(app).post("/api/v1/auth/login").send({ email: "a@x.io", password: "password123" });
    const oldRefresh = refreshCookie(login);
    const newRefresh = refreshCookie(await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(200));
    await request(app).post("/api/v1/auth/logout").set("Cookie", newRefresh).expect(204);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(401);
  });

  it("clears a stale session flag when refresh has no token", async () => {
    const res = await request(app).post("/api/v1/auth/refresh").set("Cookie", "orbit_session=1").expect(401);
    const cookies = res.headers["set-cookie"] as unknown as string[];
    expect(cookies.some((c) => c.startsWith("orbit_session=;"))).toBe(true);
  });

  it("lets only admins invite, and invites can be accepted once", async () => {
    await createUser("admin@x.io", "ADMIN");
    await createUser("member@x.io");
    const admin = request.agent(app);
    const member = request.agent(app);
    await admin.post("/api/v1/auth/login").send({ email: "admin@x.io", password: "password123" });
    await member.post("/api/v1/auth/login").send({ email: "member@x.io", password: "password123" });

    await member.post("/api/v1/users/invite").send({ email: "new@x.io", name: "New" }).expect(403);
    const invite = await admin.post("/api/v1/users/invite").send({ email: "new@x.io", name: "New" }).expect(201);
    const token = invite.body.inviteUrl.split("/invite/")[1];

    await request(app).post("/api/v1/auth/accept-invite").send({ token, password: "newpassword" }).expect(200);
    await request(app).post("/api/v1/auth/accept-invite").send({ token, password: "newpassword" }).expect(400);
    await request(app).post("/api/v1/auth/login").send({ email: "new@x.io", password: "newpassword" }).expect(200);
  });

  it("blocks deactivated users", async () => {
    const admin = await createUser("admin@x.io", "ADMIN");
    const user = await createUser("u@x.io");
    const agent = request.agent(app);
    await agent.post("/api/v1/auth/login").send({ email: "admin@x.io", password: "password123" });
    await agent.delete(`/api/v1/users/${admin.id}`).expect(400);
    await agent.delete(`/api/v1/users/${user.id}`).expect(204);
    await request(app).post("/api/v1/auth/login").send({ email: "u@x.io", password: "password123" }).expect(401);

    // Admins see who's deactivated and can bring them back (old password works again); others can't.
    expect((await agent.get("/api/v1/users/deactivated").expect(200)).body.users.map((u: { id: string }) => u.id)).toEqual([user.id]);
    const member = await signedIn("m@x.io");
    await member.agent.get("/api/v1/users/deactivated").expect(403);
    await member.agent.post(`/api/v1/users/${user.id}/reactivate`).expect(403);
    await agent.post(`/api/v1/users/${user.id}/reactivate`).expect(200);
    expect((await agent.get("/api/v1/users/deactivated").expect(200)).body.users).toEqual([]);
    await request(app).post("/api/v1/auth/login").send({ email: "u@x.io", password: "password123" }).expect(200);

    // Only with a free seat.
    await agent.delete(`/api/v1/users/${user.id}`).expect(204);
    await prisma.company.update({ where: { id: TEST_COMPANY }, data: { maxSeats: 2 } });
    forgetCompany(TEST_COMPANY);
    expect((await agent.post(`/api/v1/users/${user.id}/reactivate`).expect(409)).body.error.code).toBe("seat_limit");
  });
});
