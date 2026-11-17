import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { forgetCompany } from "../src/services/companies.service";
import { resetDb, signedIn, TEST_COMPANY } from "./helpers";

beforeEach(resetDb);

async function setFeatures(features: string[]) {
  await prisma.company.update({ where: { id: TEST_COMPANY }, data: { features } });
  forgetCompany(TEST_COMPANY);
}

describe("features per company", () => {
  it("switched off means not there (REST, sidebar, assistant), and nothing is lost when switched back on", async () => {
    const { agent } = await signedIn("u@x.io", "ADMIN");
    const spaceId = (await agent.post("/api/v1/spaces").send({ name: "Docs" }).expect(201)).body.id;
    const note = (await agent.post("/api/v1/notes").send({ spaceId, title: "Plan" }).expect(201)).body.note;
    const general = (await agent.get("/api/v1/chat/channels").expect(200)).body.channels[0];
    await agent.post(`/api/v1/chat/channels/${general.id}/messages`).send({ body: "hello" }).expect(201);

    await setFeatures(["calls"]);
    const off = (path: string) =>
      agent
        .get(path)
        .expect(403)
        .then((r) => expect(r.body.error.code).toBe("feature_disabled"));
    await off("/api/v1/chat/channels");
    await off(`/api/v1/notes/${note.id}`);
    await off("/api/v1/time-entries/current");
    await off("/api/v1/reports/summary");
    await agent
      .post("/api/v1/assistant/chat")
      .send({ messages: [{ role: "user", text: "hi" }] })
      .expect(403);
    await agent.get("/api/v1/integrations/google/connect").expect(403);
    expect((await agent.get("/api/v1/spaces").expect(200)).body.spaces[0].notes).toEqual([]);
    expect((await agent.get("/api/v1/auth/me").expect(200)).body.user.company.features).toEqual(["calls"]);
    // Always-on parts keep working.
    await agent.post("/api/v1/tasks").send({ title: "Still here" }).expect(201);

    await setFeatures(["chat", "notes"]);
    expect((await agent.get(`/api/v1/notes/${note.id}`).expect(200)).body.note.title).toBe("Plan");
    expect((await agent.get(`/api/v1/chat/channels/${general.id}/messages`).expect(200)).body.messages.map((m: { body: string }) => m.body)).toEqual(["hello"]);
  });
});
