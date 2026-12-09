import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "../src/lib/prisma";
import { testOutbox } from "../src/lib/mailer";
import { asSystem } from "../src/lib/tenant";
import { app, resetDb, signedIn, TEST_COMPANY } from "./helpers";

beforeEach(resetDb);

async function superAdmin() {
  const owner = await signedIn("owner@zingplanner.io", "ADMIN");
  await prisma.user.update({ where: { id: owner.user.id }, data: { isSuperAdmin: true } });
  return owner;
}

const tokenFrom = (url: string) => url.split("/invite/")[1];
/** As if every emailed link had run out. */
const expireLinks = () => asSystem(() => prisma.user.updateMany({ where: { inviteToken: { not: null } }, data: { inviteExpiry: new Date(Date.now() - 1000) } }));

describe("platform console", () => {
  it("is only for the super admin", async () => {
    const { agent } = await signedIn("admin@x.io", "ADMIN");
    await agent.get("/api/v1/platform/companies").expect(403);
    await agent.post("/api/v1/platform/companies").send({ name: "Acme", slug: "acme" }).expect(403);
    expect((await agent.get("/api/v1/auth/me").expect(200)).body.user).toMatchObject({ isSuperAdmin: false, company: { id: TEST_COMPANY, name: "Test Co" } });
  });

  it("creates a company, invites its admin, who invites a member into the same company", async () => {
    const owner = await superAdmin();
    expect((await owner.agent.get("/api/v1/auth/me").expect(200)).body.user.isSuperAdmin).toBe(true);

    const company = (
      await owner.agent
        .post("/api/v1/platform/companies")
        .send({ name: "Acme Inc", slug: "Acme", features: ["chat", "notes"], maxSeats: 2 })
        .expect(201)
    ).body.company;
    expect(company).toMatchObject({ name: "Acme Inc", slug: "acme", features: ["chat", "notes"], maxSeats: 2, status: "ACTIVE", activeUsers: 0, pendingInvites: 0 });
    await owner.agent.post("/api/v1/platform/companies").send({ name: "Other Acme", slug: "acme" }).expect(409);

    const { admin, inviteUrl } = (await owner.agent.post(`/api/v1/platform/companies/${company.id}/admins`).send({ email: "Ada@Acme.io", name: "Ada" }).expect(201)).body;
    expect(admin).toMatchObject({ email: "ada@acme.io", pending: true });
    expect(testOutbox.at(-1)).toMatchObject({ to: "ada@acme.io", subject: "owner invited you to Acme Inc on Zing Planner" });
    // Someone who already has an account anywhere in Zing Planner can't be invited again.
    await owner.agent.post(`/api/v1/platform/companies/${company.id}/admins`).send({ email: "owner@zingplanner.io", name: "Me" }).expect(409);

    // No second email while the first link still works; once it has expired, a fresh link replaces it.
    const resendUrl = `/api/v1/platform/companies/${company.id}/admins/${admin.id}/resend`;
    expect((await owner.agent.post(resendUrl).expect(429)).body.error).toMatchObject({ code: "link_still_valid", message: expect.stringContaining("48 hours") });
    expect(testOutbox).toHaveLength(1);
    await expireLinks();
    const resent = (await owner.agent.post(resendUrl).expect(200)).body.inviteUrl;
    await request(app)
      .post("/api/v1/auth/accept-invite")
      .send({ token: tokenFrom(inviteUrl), password: "password123" })
      .expect(400);
    const ada = request.agent(app);
    await ada
      .post("/api/v1/auth/accept-invite")
      .send({ token: tokenFrom(resent), password: "password123" })
      .expect(200);
    const me = (await ada.get("/api/v1/auth/me").expect(200)).body.user;
    expect(me).toMatchObject({ role: "ADMIN", isSuperAdmin: false, company: { id: company.id, name: "Acme Inc", features: ["chat", "notes"] } });
    expect((await ada.get("/api/v1/spaces").expect(200)).body.spaces.map((s: { name: string }) => s.name)).toEqual(["General"]);

    // Ada invites a member: they land in Acme. Seats (2) are then full.
    const nina = (await ada.post("/api/v1/users/invite").send({ email: "nina@acme.io", name: "Nina" }).expect(201)).body.user;
    expect(await asSystem(() => prisma.user.findUnique({ where: { id: nina.id }, select: { companyId: true } }))).toEqual({ companyId: company.id });
    expect((await ada.post("/api/v1/users/invite").send({ email: "otto@acme.io", name: "Otto" }).expect(409)).body.error.code).toBe("seat_limit");
    await owner.agent.patch(`/api/v1/platform/companies/${company.id}`).send({ maxSeats: null }).expect(200);
    await ada.post("/api/v1/users/invite").send({ email: "otto@acme.io", name: "Otto" }).expect(201);

    const listed = (await owner.agent.get("/api/v1/platform/companies").expect(200)).body.companies;
    expect(listed.find((c: { id: string }) => c.id === company.id)).toMatchObject({ activeUsers: 1, pendingInvites: 2 });
    const detail = (await owner.agent.get(`/api/v1/platform/companies/${company.id}`).expect(200)).body;
    expect(detail.admins).toEqual([{ id: admin.id, name: "Ada", email: "ada@acme.io", pending: false, active: true }]);
    // The console shows setup and head count only: nothing from inside the company.
    expect(Object.keys(detail).sort()).toEqual(["admins", "aiUsage", "company"]);
  });

  it("sets a company's monthly AI budget and shows its spend", async () => {
    const owner = await superAdmin();
    const { recordUsage, monthKey } = await import("../src/services/ai-usage.service");
    await recordUsage(TEST_COMPANY, { kind: "chat", model: "gpt-5.4-mini", input: 1_000_000, cached: 0, output: 0 });
    await recordUsage(TEST_COMPANY, { kind: "transcribe", model: "gpt-transcribe", seconds: 60 });

    const res = await owner.agent.patch(`/api/v1/platform/companies/${TEST_COMPANY}`).send({ aiBudgetUsd: 25 }).expect(200);
    expect(res.body.company.aiBudgetUsd).toBe(25);
    await owner.agent.patch(`/api/v1/platform/companies/${TEST_COMPANY}`).send({ aiBudgetUsd: 0 }).expect(400);

    const { aiUsage } = (await owner.agent.get(`/api/v1/platform/companies/${TEST_COMPANY}`).expect(200)).body;
    expect(aiUsage).toHaveLength(6);
    expect(aiUsage[0]).toMatchObject({ month: monthKey(), questions: 1, recordings: 1 });
    expect(aiUsage[0].costUsd).toBeCloseTo(0.75 + 0.0045);
    expect(aiUsage[1]).toMatchObject({ costUsd: 0, questions: 0, models: [] });

    await owner.agent.patch(`/api/v1/platform/companies/${TEST_COMPANY}`).send({ aiBudgetUsd: null }).expect(200);
  });

  it("edits the profile and logo", async () => {
    const owner = await superAdmin();
    const { id } = (await owner.agent.post("/api/v1/platform/companies").send({ name: "Acme", slug: "acme" }).expect(201)).body.company;
    const updated = (await owner.agent.patch(`/api/v1/platform/companies/${id}`).send({ name: "Acme Co", color: "#10b981", timezone: "Asia/Jakarta" }).expect(200)).body.company;
    expect(updated).toMatchObject({ name: "Acme Co", color: "#10b981", timezone: "Asia/Jakarta" });
    await owner.agent
      .patch(`/api/v1/platform/companies/${id}`)
      .send({ features: ["teleport"] })
      .expect(400);

    const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
    await owner.agent.put(`/api/v1/platform/companies/${id}/logo`).set("Content-Type", "text/plain").send("nope").expect(415);
    const withLogo = (await owner.agent.put(`/api/v1/platform/companies/${id}/logo`).set("Content-Type", "image/png").send(png).expect(200)).body.company;
    expect(withLogo.logoUrl).toMatch(new RegExp(`^/api/v1/company/${id}/logo/[a-f0-9]{24}\\.png$`));
    const file = await owner.agent.get(withLogo.logoUrl).expect(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect((await owner.agent.delete(`/api/v1/platform/companies/${id}/logo`).expect(200)).body.company.logoUrl).toBeNull();
    await owner.agent.get(withLogo.logoUrl).expect(404);
  });

  it("pauses a company: everyone is signed out and can't sign back in, until it's resumed", async () => {
    const owner = await superAdmin();
    await prisma.company.create({ data: { id: "acme", name: "Acme", slug: "acme", features: [] } });
    const ada = await signedIn("ada@acme.io", "ADMIN", "acme");

    await owner.agent.patch(`/api/v1/platform/companies/${TEST_COMPANY}`).send({ status: "SUSPENDED" }).expect(400); // not your own
    await owner.agent.patch("/api/v1/platform/companies/acme").send({ status: "SUSPENDED" }).expect(200);

    expect((await ada.agent.get("/api/v1/auth/me").expect(403)).body.error.code).toBe("company_suspended"); // existing access token
    await ada.agent.post("/api/v1/auth/refresh").expect(401);
    expect((await request(app).post("/api/v1/auth/login").send({ email: "ada@acme.io", password: "password123" }).expect(403)).body.error.code).toBe("company_suspended");

    await owner.agent.patch("/api/v1/platform/companies/acme").send({ status: "ACTIVE" }).expect(200);
    await request(app).post("/api/v1/auth/login").send({ email: "ada@acme.io", password: "password123" }).expect(200);
  });

  it("emails anyone a link to choose a new password (super admin only), signing out the old sessions once it's used", async () => {
    const owner = await superAdmin();
    await prisma.company.create({ data: { id: "acme", name: "Acme", slug: "acme", features: [] } });
    const ada = await signedIn("ada@acme.io", "ADMIN", "acme");

    await ada.agent.post("/api/v1/platform/password-reset").send({ email: "ada@acme.io" }).expect(403); // company admins can't
    await owner.agent.post("/api/v1/platform/password-reset").send({ email: "nobody@acme.io" }).expect(404);

    const { url, company } = (await owner.agent.post("/api/v1/platform/password-reset").send({ email: "ADA@acme.io" }).expect(200)).body;
    expect(company).toBe("Acme");
    expect(testOutbox.at(-1)).toMatchObject({ to: "ada@acme.io", subject: "Set a new Zing Planner password" });
    expect(testOutbox.at(-1)!.text).toContain(url);

    // The old password still works until the new one is set.
    await ada.agent.get("/api/v1/auth/me").expect(200);
    const token = url.split("/invite/")[1].split("?")[0];
    await request(app).post("/api/v1/auth/accept-invite").send({ token, password: "brand-new-pass" }).expect(200);
    await ada.agent.post("/api/v1/auth/refresh").expect(401); // signed out elsewhere
    await request(app).post("/api/v1/auth/login").send({ email: "ada@acme.io", password: "password123" }).expect(401);
    await request(app).post("/api/v1/auth/login").send({ email: "ada@acme.io", password: "brand-new-pass" }).expect(200);
    await request(app).post("/api/v1/auth/accept-invite").send({ token, password: "again-and-again" }).expect(400); // one use
  });

  it("sends one reset link at a time, valid for an hour", async () => {
    const owner = await superAdmin();
    await signedIn("ada@x.io");
    const send = () => owner.agent.post("/api/v1/platform/password-reset").send({ email: "ada@x.io" });

    await send().expect(200);
    expect(testOutbox.at(-1)!.text).toContain("valid for 1 hour");
    const expiry = (await prisma.user.findUniqueOrThrow({ where: { email: "ada@x.io" } })).inviteExpiry!;
    expect(expiry.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
    expect(expiry.getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000);

    const again = (await send().expect(429)).body.error;
    expect(again).toMatchObject({ code: "link_still_valid", message: expect.stringContaining("in 1 hour") });
    expect(testOutbox).toHaveLength(1);

    await expireLinks();
    await send().expect(200);
    expect(testOutbox).toHaveLength(2);
  });

  it("caps how many people one admin can invite in an hour", async () => {
    const { agent } = await signedIn("admin@x.io", "ADMIN");
    for (let i = 0; i < 20; i++) await agent.post("/api/v1/users/invite").send({ email: `p${i}@x.io`, name: `P${i}` }).expect(201);
    expect((await agent.post("/api/v1/users/invite").send({ email: "one-more@x.io", name: "More" }).expect(429)).body.error.code).toBe("rate_limited");
    expect(testOutbox).toHaveLength(20);
  });
});
