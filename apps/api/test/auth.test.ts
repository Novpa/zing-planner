import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";

const app = createApp();

function refreshCookie(res: request.Response) {
  const cookies = res.headers["set-cookie"] as unknown as string[];
  return cookies.find((c) => c.startsWith("orbit_rt="))!.split(";")[0];
}

async function createUser(email: string, role: "ADMIN" | "MANAGER" | "MEMBER" = "MEMBER") {
  return prisma.user.create({ data: { email, name: email, role, passwordHash: await bcrypt.hash("password123", 4) } });
}

beforeEach(async () => {
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
});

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

    // Reusing the old token is treated as theft: it fails and kills the new one too.
    await request(app).post("/api/v1/auth/refresh").set("Cookie", oldRefresh).expect(401);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", newRefresh).expect(401);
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
  });
});
