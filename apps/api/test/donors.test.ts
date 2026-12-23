import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FEATURE_KEYS, missingProfileSections, profileTemplate, prospectKeys, verifyProspects, type RawProspect } from "@orbit/shared";
import { testOutbox } from "../src/lib/mailer";
import { prisma } from "../src/lib/prisma";
import { setResearcherForTests, type ResearchRequest, type ResearchResult } from "../src/lib/research-llm";
import { isDue, lastSlot, runResearch } from "../src/services/donor-research.service";
import { createCompany, resetDb, signedIn, TEST_COMPANY } from "./helpers";

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];

/** A fake researcher answering each request with the next scripted result. */
function fakeResearcher(answers: Partial<ResearchResult>[]) {
  const requests: ResearchRequest[] = [];
  setResearcherForTests({
    async research(req) {
      requests.push(req);
      const a = answers[Math.min(requests.length - 1, answers.length - 1)];
      return { data: null, sources: [], searches: 0, usage: { model: "gpt-5.4", input: 10_000, cached: 0, output: 2_000 }, ...a };
    },
  });
  return requests;
}

const funder = (p: Partial<RawProspect> = {}): RawProspect => ({
  name: "Green Futures Foundation",
  type: "foundation",
  country: "Indonesia",
  website: "https://www.greenfutures.org/",
  contact_person: { value: "Dewi Lestari, Grants Officer", source_url: "https://greenfutures.org/contact" },
  email: { value: "Grants@GreenFutures.org", source_url: "https://greenfutures.org/contact" },
  phone: { value: "+62 21 555 0199", source_url: "https://greenfutures.org/contact" },
  address: { value: "Jl. Sudirman 1, Jakarta", source_url: "https://greenfutures.org/contact" },
  focus_areas: ["Education", "Youth"],
  typical_grant: "USD 10,000–50,000",
  deadline: "2027-03-31",
  why_match: "Funds youth education in Indonesia, matching the mission's “learning for every child”.",
  fit_score: 9,
  sources: ["https://greenfutures.org/grants"],
  ...p,
});

const PROFILE = `# Mission

Learning for every child in rural Indonesia.

# Funding needs

USD 200,000 for 40 village libraries by 2027.

# Funders we won't accept

- Tobacco
- Weapons`;

async function setUp(agent: Agent) {
  const space = (await agent.post("/api/v1/spaces").send({ name: "Fundraising" }).expect(201)).body.id as string;
  const overview = (await agent.post("/api/v1/donors/setup").send({ spaceId: space }).expect(201)).body;
  return { space, settings: overview.settings };
}

const settingsBody = (over: object = {}) => ({
  enabled: true,
  extraNoteIds: [],
  strategyNoteId: null,
  orgTypes: ["foundation", "corporate"],
  regions: ["Southeast Asia"],
  focus: "Rural education",
  grantSize: "USD 10k–100k",
  weeklyLimit: 10,
  weekday: 0,
  hour: 7,
  ...over,
});

const rowsOf = async (tableId: string) => prisma.dataRow.findMany({ where: { tableId }, orderBy: { position: "asc" } });

beforeEach(resetDb);
afterEach(() => setResearcherForTests(undefined));

describe("checking research results", () => {
  it("keeps contact facts only from pages the search really visited, and drops what can't be trusted", () => {
    const seen = ["https://greenfutures.org/contact#team", "https://greenfutures.org/grants?utm_source=x", "https://www.greenfutures.org"];
    const [p] = verifyProspects([funder({ phone: { value: "+62 21 555 0199", source_url: "https://made-up.example/phone" } })], seen);
    expect(p).toMatchObject({ email: "grants@greenfutures.org", contactPerson: "Dewi Lestari, Grants Officer", phone: "", fitScore: 9, focusAreas: "Education, Youth" });
    expect(p.sources).toEqual(["https://www.greenfutures.org/", "https://greenfutures.org/grants"]);

    // No website, no visited page, or a funder the profile won't accept: dropped.
    expect(verifyProspects([funder({ website: "not a url" })], seen)).toEqual([]);
    expect(verifyProspects([funder({ website: "https://other.org", sources: ["https://other.org/a"] })], seen)).toEqual([]);
    expect(verifyProspects([funder({ name: "Big Tobacco Giving" })], seen, ["- Tobacco"])).toEqual([]);
    // Invalid email and too-short phone become empty.
    const [q] = verifyProspects([funder({ email: { value: "write to us", source_url: "https://greenfutures.org/contact" }, phone: { value: "123", source_url: "https://greenfutures.org/contact" } })], seen);
    expect(q).toMatchObject({ email: "", phone: "" });
  });

  it("recognises a funder by its website, or by name and country", () => {
    expect(prospectKeys({ website: "https://www.GreenFutures.org/about", name: "Green Futures", country: "ID" })[0]).toBe("site:greenfutures.org");
    expect(prospectKeys({ website: "", name: "Green  Futures!", country: "ID" })).toEqual(["name:green futures|id"]);
  });

  it("finds which profile headings are still empty", () => {
    expect(missingProfileSections("")).toEqual(["Mission", "Funding needs"]);
    expect(missingProfileSections(profileTemplate().replace(/^#+ /gm, ""))).toEqual(["Mission", "Funding needs"]); // hints only
    expect(missingProfileSections("Mission\nTeach kids\nFunding needs\n$1m")).toEqual([]);
  });
});

describe("research schedule", () => {
  it("runs once a week, at the company's local day and hour", () => {
    // Monday 07:00 in Jakarta (UTC+7) is Monday 00:00 UTC.
    const wed = new Date("2026-12-23T10:00:00Z");
    expect(lastSlot(0, 7, "Asia/Jakarta", wed).toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(lastSlot(2, 18, "Asia/Jakarta", wed).toISOString()).toBe("2026-12-16T11:00:00.000Z"); // today 18:00 hasn't come yet
    const created = new Date("2026-12-22T00:00:00Z");
    expect(isDue({ weekday: 0, hour: 7, lastRunAt: null, createdAt: created }, "Asia/Jakarta", wed)).toBe(false); // set up after Monday's slot
    expect(isDue({ weekday: 0, hour: 7, lastRunAt: null, createdAt: created }, "Asia/Jakarta", new Date("2026-12-28T01:00:00Z"))).toBe(true);
    expect(isDue({ weekday: 0, hour: 7, lastRunAt: new Date("2026-12-28T00:30:00Z"), createdAt: created }, "Asia/Jakarta", new Date("2026-12-28T05:00:00Z"))).toBe(false);
  });
});

describe("donor research", () => {
  it("is set up by admins: an Organisation profile and a Donor prospects table, off until the profile is filled in", async () => {
    const member = await signedIn("m@x.io");
    await member.agent.get("/api/v1/donors").expect(403);
    const { agent } = await signedIn("a@x.io", "ADMIN");
    expect((await agent.get("/api/v1/donors").expect(200)).body).toEqual({ settings: null, runs: [] });

    const { settings } = await setUp(agent);
    expect(settings).toMatchObject({ enabled: false, missingProfile: ["Mission", "Funding needs"], nextRunAt: null });
    const table = await prisma.dataTable.findUniqueOrThrow({ where: { id: settings.tableId }, include: { columns: { orderBy: { position: "asc" } } } });
    expect(table.name).toBe("Donor prospects");
    expect(table.columns.map((c) => c.name)).toContain("Why they match");
    expect(table.columns.slice(-3).map((c) => c.name)).toEqual(["Status", "Owner", "Notes"]);
    await agent.post("/api/v1/donors/setup").send({ spaceId: settings.spaceId }).expect(409);

    await agent.put("/api/v1/donors").send(settingsBody()).expect(400); // profile still empty
    const applied = (await agent.post("/api/v1/donors/profile/apply").send({ markdown: PROFILE }).expect(200)).body;
    expect(applied.settings.missingProfile).toEqual([]);
    const versions = (await agent.get(`/api/v1/notes/${settings.profileNoteId}/versions`).expect(200)).body.versions;
    expect(versions.map((v: { reason: string }) => v.reason).slice(0, 2)).toEqual(["zing", "before-zing"]);
    const on = (await agent.put("/api/v1/donors").send(settingsBody()).expect(200)).body.settings;
    expect(on.enabled).toBe(true);
    expect(on.nextRunAt).not.toBeNull();

    await createCompany("off", { features: FEATURE_KEYS.filter((f) => f !== "donors") });
    const other = await signedIn("o@y.io", "ADMIN", "off");
    await other.agent.get("/api/v1/donors").expect(403);
  });

  it("finds funders, checks their facts, adds them to the table, and keeps the team's columns as they are", async () => {
    const { agent, user } = await signedIn("a@x.io", "ADMIN");
    const { settings } = await setUp(agent);
    await agent.post("/api/v1/donors/profile/apply").send({ markdown: PROFILE }).expect(200);
    await agent.put("/api/v1/donors").send(settingsBody()).expect(200);
    const visited = ["https://greenfutures.org/contact", "https://greenfutures.org/grants", "https://brightkids.org/"];
    const requests = fakeResearcher([
      {
        data: {
          prospects: [
            funder(),
            funder({ name: "Bright Kids Fund", website: "https://brightkids.org", contact_person: null, email: { value: "x@brightkids.org", source_url: "https://guess.example" }, phone: null, address: null, sources: [] }),
            funder({ name: "Tobacco Kids Fund", website: "https://brightkids.org/t" }),
            funder({ name: "Made Up Fund", website: "https://made-up.example", sources: [] }),
          ],
        },
        sources: visited,
        searches: 12,
      },
    ]);

    const run = await runResearch(TEST_COMPANY);
    expect(run).toMatchObject({ status: "done", added: 2, updated: 0, decision: null });
    expect(requests[0].webSearch).toBe(true);
    expect(requests[0].input).toContain("Learning for every child");
    expect(requests[0].input).toContain("Southeast Asia");

    const ids = (await prisma.donorResearch.findFirstOrThrow()).columnIds as Record<string, string>;
    const rows = await rowsOf(settings.tableId);
    expect(rows).toHaveLength(2);
    const [green, bright] = rows.map((r) => r.values as Record<string, unknown>);
    expect(green).toMatchObject({ [ids.name]: "Green Futures Foundation", [ids.email]: "grants@greenfutures.org", [ids.phone]: "+62 21 555 0199", [ids.status]: "dsnew0000", [ids.score]: 9 });
    expect(bright[ids.email]).toBeUndefined(); // its email's page was never visited

    // Usage: the model's tokens and 12 searches at $0.01.
    const usage = await prisma.aiUsage.findMany({ where: { companyId: TEST_COMPANY }, orderBy: { model: "asc" } });
    expect(usage.map((u) => [u.model, u.kind, u.requests])).toEqual([
      ["research:gpt-5.4", "research", 1],
      ["web-search", "search", 12],
    ]);
    expect(usage[1].costUsd).toBeCloseTo(0.12);

    // Admins hear about it.
    expect(testOutbox.some((m) => m.to === user.email && m.subject.startsWith("Donor research is ready"))).toBe(true);

    // The team works on a row; next week Zing refreshes its facts but leaves Status and Notes alone.
    await agent.patch(`/api/v1/tables/rows/${rows[0].id}`).send({ values: { [ids.status]: "dscontacted", [ids.notes]: "Called Dewi" } }).expect(200);
    await prisma.donorResearchRun.updateMany({ data: { startedAt: new Date(Date.now() - 2 * 60 * 60_000) } });
    fakeResearcher([{ data: { prospects: [funder({ deadline: "2027-06-30", email: null })] }, sources: visited }]);
    const again = await runResearch(TEST_COMPANY);
    expect(again).toMatchObject({ status: "done", added: 0, updated: 1 });
    const refreshed = (await prisma.dataRow.findUniqueOrThrow({ where: { id: rows[0].id } })).values as Record<string, unknown>;
    expect(refreshed).toMatchObject({ [ids.deadline]: "2027-06-30", [ids.status]: "dscontacted", [ids.notes]: "Called Dewi", [ids.email]: "grants@greenfutures.org" });
    expect(await prisma.dataChange.count({ where: { tableId: settings.tableId, rowId: rows[0].id } })).toBeGreaterThan(1); // in the table's History
  });

  it("suggests a strategy update that admins approve (with versions kept) or reject", async () => {
    const { agent } = await signedIn("a@x.io", "ADMIN");
    const { space } = await setUp(agent);
    await agent.post("/api/v1/donors/profile/apply").send({ markdown: PROFILE }).expect(200);
    const strategy = (await agent.post("/api/v1/notes").send({ spaceId: space, title: "Fundraising strategy", markdown: "# Goals\n\nRaise USD 200,000." }).expect(201)).body.note;
    await agent.put("/api/v1/donors").send(settingsBody({ strategyNoteId: strategy.id })).expect(200);
    const update = "# What changed this week\n\n- Added Green Futures Foundation (deadline 31 March).\n\n# Goals\n\nRaise USD 200,000.";
    const requests = fakeResearcher([
      { data: { prospects: [funder()] }, sources: ["https://greenfutures.org/contact", "https://greenfutures.org/grants"] },
      { data: { worth_changing: true, summary: "Added a strong new foundation with a March deadline.", document: update } },
    ]);

    const run = await runResearch(TEST_COMPANY);
    expect(run).toMatchObject({ status: "done", decision: "pending", proposalSummary: "Added a strong new foundation with a March deadline." });
    expect(requests[1].webSearch).toBeFalsy();
    expect(requests[1].input).toContain("Raise USD 200,000");
    expect(requests[1].input).toContain("Green Futures Foundation");
    // Nothing changes until an admin approves.
    expect((await prisma.note.findUniqueOrThrow({ where: { id: strategy.id } })).text).not.toContain("What changed this week");

    const member = await signedIn("m@x.io");
    await member.agent.post(`/api/v1/donors/runs/${run.id}/approve`).send({}).expect(403);
    const approved = (await agent.post(`/api/v1/donors/runs/${run.id}/approve`).send({}).expect(200)).body.run;
    expect(approved).toMatchObject({ decision: "approved", decidedBy: { name: "a" } });
    expect((await prisma.note.findUniqueOrThrow({ where: { id: strategy.id } })).text).toContain("What changed this week");
    const versions = (await agent.get(`/api/v1/notes/${strategy.id}/versions`).expect(200)).body.versions;
    expect(versions.slice(0, 2).map((v: { reason: string }) => v.reason)).toEqual(["zing", "before-zing"]);
    expect(versions[1].preview).not.toContain("What changed"); // the old text is kept
    await agent.post(`/api/v1/donors/runs/${run.id}/approve`).send({}).expect(409);

    // A second proposal, rejected: the note stays as it is.
    await prisma.donorResearchRun.updateMany({ data: { startedAt: new Date(Date.now() - 2 * 60 * 60_000) } });
    fakeResearcher([
      { data: { prospects: [funder({ name: "Bright Kids Fund", website: "https://brightkids.org", sources: ["https://brightkids.org"] })] }, sources: ["https://brightkids.org"] },
      { data: { worth_changing: true, summary: "Another one.", document: "# Totally new\n\nReplace everything with something else entirely." } },
    ]);
    const second = await runResearch(TEST_COMPANY);
    await agent.post(`/api/v1/donors/runs/${second.id}/reject`).expect(200);
    expect((await prisma.note.findUniqueOrThrow({ where: { id: strategy.id } })).text).not.toContain("Totally new");
    expect((await agent.get(`/api/v1/donors/runs/${second.id}`).expect(200)).body.run).toMatchObject({ decision: "rejected", proposalMarkdown: expect.stringContaining("Totally new") });
  });

  it("skips the run when the AI budget is used up, and says why", async () => {
    const { agent } = await signedIn("a@x.io", "ADMIN");
    await setUp(agent);
    await agent.post("/api/v1/donors/profile/apply").send({ markdown: PROFILE }).expect(200);
    await agent.put("/api/v1/donors").send(settingsBody()).expect(200);
    await prisma.company.update({ where: { id: TEST_COMPANY }, data: { aiBudgetUsd: 1 } });
    await prisma.aiUsage.create({ data: { companyId: TEST_COMPANY, month: new Date().toISOString().slice(0, 7), model: "gpt-5.4", kind: "chat", costUsd: 2 } });
    const requests = fakeResearcher([{ data: { prospects: [] } }]);
    const run = await runResearch(TEST_COMPANY);
    expect(run.status).toBe("skipped");
    expect(run.error).toContain("budget");
    expect(requests).toHaveLength(0);
  });
});
