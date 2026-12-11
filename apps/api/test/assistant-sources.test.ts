import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ServerBlockNoteEditor } from "@blocknote/server-util";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { NOTE_FRAGMENT, type AssistantStreamEvent } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { createOpenAiClient, setLlmForTests, type LlmChunk, type LlmClient, type LlmMessage } from "../src/lib/llm";
import { setStorageForTests, type Storage } from "../src/lib/storage";
import { assistantLimiter } from "../src/services/assistant.service";
import { resetDb, signedIn } from "./helpers";

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];
type ToolMessage = Extract<LlmMessage, { role: "tool" }>;

/** A fake model: each step gets the conversation so far and returns the chunks to "stream". */
function fakeModel(steps: ((messages: LlmMessage[]) => LlmChunk[])[]): LlmClient & { calls: LlmMessage[][] } {
  const calls: LlmMessage[][] = [];
  return {
    model: "fake",
    calls,
    async *stream({ messages }) {
      calls.push(structuredClone(messages));
      for (const chunk of steps[Math.min(calls.length - 1, steps.length - 1)](messages)) yield chunk;
    },
  };
}
let n = 0;
const call = (name: string, args: Record<string, unknown> = {}): LlmChunk => ({ toolCall: { name, args, id: `c${++n}` } });
const toolMessages = (messages: LlmMessage[]) => messages.filter((m): m is ToolMessage => m.role === "tool");
const results = (messages: LlmMessage[]) => toolMessages(messages).map((m) => m.result as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any

const events = (text: string): AssistantStreamEvent[] =>
  text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
const ask = (agent: Agent, text: string) => agent.post("/api/v1/assistant/chat").send({ messages: [{ role: "user", text }] }).expect(200);

/** Runs one question where the model makes these tool calls, and returns what the tools answered. */
async function toolsAnswer(agent: Agent, calls: LlmChunk[]) {
  const model = fakeModel([() => calls, () => [{ text: "ok" }]]);
  setLlmForTests(model);
  const res = await ask(agent, "Review our data");
  return { results: results(model.calls[1]), messages: model.calls[1], events: events(res.text) };
}

/** Storage in memory, with real bytes so files can be read. */
function fakeStorage() {
  const objects = new Map<string, Buffer>();
  const storage: Storage = {
    uploadUrl: async (key) => `https://r2.test/upload/${key}`,
    downloadUrl: async (key) => `https://r2.test/get/${key}`,
    size: async (key) => objects.get(key)?.length ?? null,
    read: async (key) => objects.get(key)!,
    remove: async (keys) => keys.forEach((k) => objects.delete(k)),
  };
  return { storage, objects };
}
let store: ReturnType<typeof fakeStorage>;

beforeEach(async () => {
  await resetDb();
  assistantLimiter.reset();
  store = fakeStorage();
  setStorageForTests(store.storage);
});
afterEach(() => {
  setLlmForTests(undefined);
  setStorageForTests(undefined);
});

const newSpace = async (agent: Agent, body: object) => (await agent.post("/api/v1/spaces").send(body).expect(201)).body.id as string;
async function vendorsTable(agent: Agent, spaceId: string) {
  const table = (
    await agent
      .post("/api/v1/tables")
      .send({
        spaceId,
        name: "Vendors",
        columns: [
          { name: "Vendor", type: "text" },
          { name: "Late deliveries", type: "number" },
          { name: "Status", type: "select", options: { choices: [{ id: "choiceactive", label: "Active", color: "green" }] } },
          { name: "Contract", type: "files" },
        ],
      })
      .expect(201)
  ).body.table;
  const [vendor, late, status, contract] = table.columns.map((c: { id: string }) => c.id);
  return { table, vendor, late, status, contract };
}
async function uploadFile(agent: Agent, tableId: string, name: string, mime: string, bytes: Buffer) {
  const start = (await agent.post(`/api/v1/tables/${tableId}/files`).send({ name, size: bytes.length, mime }).expect(201)).body;
  store.objects.set(decodeURIComponent(new URL(start.uploadUrl).pathname.replace("/upload/", "")), bytes);
  return (await agent.post(`/api/v1/tables/files/${start.file.id}/complete`).expect(200)).body.file;
}

describe("Zing reading the workspace", () => {
  it("reads tables and notes the user can see, with links to cite, and never private ones", async () => {
    const { agent } = await signedIn("alice@x.io");
    const { agent: bob } = await signedIn("bob@x.io");
    const ops = await newSpace(agent, { name: "Ops" });
    const secret = await newSpace(bob, { name: "Bob only", isPrivate: true });
    const { table, vendor, late, status } = await vendorsTable(agent, ops);
    await agent
      .post(`/api/v1/tables/${table.id}/rows`)
      .send({ rows: [{ values: { [vendor]: "PT Maju", [late]: 5, [status]: "choiceactive" } }, { values: { [vendor]: "CV Jaya", [late]: 1 } }] })
      .expect(201);
    const note = (await agent.post("/api/v1/notes").send({ spaceId: ops, title: "Q3 plan", markdown: "Cut PT Maju delays by half." }).expect(201)).body.note;
    const hiddenTable = (await bob.post("/api/v1/tables").send({ spaceId: secret, name: "Salaries" }).expect(201)).body.table;
    const hiddenNote = (await bob.post("/api/v1/notes").send({ spaceId: secret, title: "Bonus ideas" }).expect(201)).body.note;

    const { results: r } = await toolsAnswer(agent, [
      call("list_sources"),
      call("read_table", { table_id: table.id }),
      call("read_note", { note_id: note.id }),
      call("search_sources", { query: "maju" }),
      call("read_table", { table_id: hiddenTable.id }),
      call("read_note", { note_id: hiddenNote.id }),
    ]);

    expect(r[0].spaces).toEqual([
      expect.objectContaining({
        space: "Ops",
        tables: [expect.objectContaining({ table_id: table.id, name: "Vendors", link: `/tables/${table.id}` })],
        notes: [expect.objectContaining({ note_id: note.id, title: "Q3 plan", link: `/notes/${note.id}` })],
      }),
    ]); // Bob's private space isn't listed

    expect(r[1]).toMatchObject({ table: "Vendors", space: "Ops", total_rows: 2 });
    expect(r[1].columns).toEqual([
      { name: "Vendor", type: "text" },
      { name: "Late deliveries", type: "number" },
      { name: "Status", type: "select", options: ["Active"] },
      { name: "Contract", type: "files" },
    ]);
    expect(r[1].rows[0]).toEqual({ row: 1, row_link: expect.stringMatching(new RegExp(`^/tables/${table.id}\\?row=`)), Vendor: "PT Maju", "Late deliveries": 5, Status: "Active" });
    expect(r[1].next_offset).toBeUndefined();

    expect(r[2]).toMatchObject({ title: "Q3 plan", space: "Ops", link: `/notes/${note.id}`, text: "Cut PT Maju delays by half." });
    expect(r[3].rows.map((x: { text: string }) => x.text)).toEqual(expect.arrayContaining([expect.stringContaining("PT Maju")]));
    expect(r[3].notes).toEqual([expect.objectContaining({ title: "Q3 plan" })]);

    expect(r[4].error).toMatch(/No table with that id/);
    expect(r[5].error).toMatch(/No note with that id/);
  });

  it("reads big tables a page at a time", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table, vendor } = await vendorsTable(agent, await newSpace(agent, { name: "Ops" }));
    await agent
      .post(`/api/v1/tables/${table.id}/rows`)
      .send({ rows: Array.from({ length: 250 }, (_, i) => ({ values: { [vendor]: `Vendor ${i + 1}` } })) })
      .expect(201);

    const { results: r } = await toolsAnswer(agent, [call("read_table", { table_id: table.id }), call("read_table", { table_id: table.id, offset: 200 })]);
    expect(r[0]).toMatchObject({ total_rows: 250, next_offset: 200 });
    expect(r[0].rows).toHaveLength(200);
    expect(r[1].rows.map((x: { Vendor: string }) => x.Vendor)).toEqual(Array.from({ length: 50 }, (_, i) => `Vendor ${i + 201}`));
    expect(r[1].next_offset).toBeUndefined();
  });

  it("works out statistics over every row, overall and per group", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table, vendor, late, status } = await vendorsTable(agent, await newSpace(agent, { name: "Ops" }));
    await agent
      .post(`/api/v1/tables/${table.id}/rows`)
      .send({
        rows: Array.from({ length: 300 }, (_, i) => ({ values: { [vendor]: i % 3 === 0 ? "PT Maju" : "CV Jaya", [late]: i % 3 === 0 ? 4 : 1, ...(i < 100 && { [status]: "choiceactive" }) } })),
      })
      .expect(201);

    const { results: r } = await toolsAnswer(agent, [
      call("table_stats", { table_id: table.id }),
      call("table_stats", { table_id: table.id, group_by: "vendor", columns: ["Late deliveries"] }),
      call("table_stats", { table_id: table.id, group_by: "Region" }),
    ]);
    expect(r[0]).toMatchObject({ table: "Vendors", total_rows: 300 });
    expect(r[0].columns["Late deliveries"]).toEqual({ type: "number", filled: "300/300", sum: 600, avg: 2, median: 1, min: 1, max: 4 });
    expect(r[0].columns.Status).toEqual({ type: "select", filled: "100/300", distinct_values: 1, counts: { Active: 100 } });
    expect(r[0].columns.Vendor).toMatchObject({ distinct_values: 2, counts: { "CV Jaya": 200, "PT Maju": 100 } });
    expect(r[1].groups).toEqual([
      { Vendor: "CV Jaya", rows: 200, "Late deliveries": expect.objectContaining({ sum: 200, avg: 1 }) },
      { Vendor: "PT Maju", rows: 100, "Late deliveries": expect.objectContaining({ sum: 400, avg: 4 }) },
    ]);
    expect(r[2].error).toMatch(/No column "Region" in Vendors. Columns: Vendor, Late deliveries, Status, Contract/);
  });

  it("reads files in cells: text as text, PDFs and images handed to the model (a few per question)", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table, contract } = await vendorsTable(agent, await newSpace(agent, { name: "Ops" }));
    const csv = await uploadFile(agent, table.id, "prices.csv", "text/csv", Buffer.from("item,price\nsteel,120\n"));
    const pdfs = await Promise.all([1, 2, 3, 4].map((i) => uploadFile(agent, table.id, `contract-${i}.pdf`, "application/pdf", Buffer.from(`%PDF-${i}`))));
    const docx = await uploadFile(agent, table.id, "terms.doc", "application/msword", Buffer.from("old"));
    const rowId = (await agent.post(`/api/v1/tables/${table.id}/rows`).send({ rows: [{}] }).expect(201)).body.rows[0].id;
    await agent.patch(`/api/v1/tables/rows/${rowId}`).send({ values: { [contract]: [csv, ...pdfs, docx] } }).expect(200);

    // The table lists the files with ids to read.
    const listed = (await toolsAnswer(agent, [call("read_table", { table_id: table.id })])).results[0].rows[0].Contract;
    expect(listed[0]).toEqual({ file: "prices.csv", file_id: csv.id, type: "text/csv" });

    const { results: r, messages } = await toolsAnswer(agent, [call("read_file", { file_id: csv.id }), ...pdfs.map((p) => call("read_file", { file_id: p.id })), call("read_file", { file_id: docx.id })]);
    expect(r[0]).toMatchObject({ file: "prices.csv", text: "item,price\nsteel,120\n", link: `/api/v1/tables/files/${csv.id}` });
    expect(r[1]).toMatchObject({ file: "contract-1.pdf", note: expect.stringContaining("attached") });
    expect(r[4].error).toMatch(/up to 3 PDFs or images per question/);
    expect(r[5].error).toMatch(/DOC file.*Word \(\.docx\), Excel \(\.xlsx\).*Older \.doc\/\.xls/);
    const attached = toolMessages(messages).flatMap((m) => m.attachments ?? []);
    expect(attached).toEqual([1, 2, 3].map((i) => ({ name: `contract-${i}.pdf`, mime: "application/pdf", data: Buffer.from(`%PDF-${i}`).toString("base64") })));
  });

  it("reads Word and Excel files as text", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table } = await vendorsTable(agent, await newSpace(agent, { name: "Ops" }));

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    const para = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${para("Supply agreement")}${para("Payment within 30 days.")}</w:body></w:document>`);
    const word = await uploadFile(agent, table.id, "agreement.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", await zip.generateAsync({ type: "nodebuffer" }));

    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Prices");
    sheet.addRows([["Item", "Price", "Since"], ["Arabica", 120, new Date("2026-01-15")], ["Total", { formula: "B2*2", result: 240 }]]);
    book.addWorksheet("Notes").addRow(["Prices in USD per kg"]);
    const excel = await uploadFile(agent, table.id, "prices.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Buffer.from(await book.xlsx.writeBuffer()));
    const broken = await uploadFile(agent, table.id, "broken.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Buffer.from("not a zip"));

    const { results: r } = await toolsAnswer(agent, [call("read_file", { file_id: word.id }), call("read_file", { file_id: excel.id }), call("read_file", { file_id: broken.id })]);
    expect(r[0].text).toBe("Supply agreement\n\nPayment within 30 days.");
    expect(r[1].text).toBe('## Sheet "Prices" (3 rows, tab-separated)\nItem\tPrice\tSince\nArabica\t120\t2026-01-15\nTotal\t240\n\n## Sheet "Notes" (1 rows, tab-separated)\nPrices in USD per kg');
    expect(r[2].error).toMatch(/couldn't be opened/);
  });

  it("files of tables the user can't see stay closed", async () => {
    const { agent: bob } = await signedIn("bob@x.io");
    const { agent } = await signedIn("alice@x.io");
    const { table } = await vendorsTable(bob, await newSpace(bob, { name: "Bob only", isPrivate: true }));
    const file = await uploadFile(bob, table.id, "salaries.csv", "text/csv", Buffer.from("secret"));
    const { results: r } = await toolsAnswer(agent, [call("read_file", { file_id: file.id })]);
    expect(r[0]).toEqual({ error: "File not found" });
  });

  it("only offers what the company has switched on", async () => {
    const { agent } = await signedIn("u@x.io");
    await prisma.company.update({ where: { id: "testco" }, data: { features: ["assistant"] } });
    const { forgetCompany } = await import("../src/services/companies.service");
    forgetCompany("testco");
    const { results: r } = await toolsAnswer(agent, [call("list_sources"), call("propose_strategy_document", { space: "Ops", content: "x".repeat(60) })]);
    expect(r).toEqual([{ error: "Unknown tool list_sources" }, { error: "Unknown tool propose_strategy_document" }]);
  });
});

describe("strategy documents", () => {
  const doc = `## Summary\n\nDeliveries from **PT Maju** are late most often ([Vendors](/tables/t1)).\n\n## Action plan\n\n1. Renegotiate terms\n2. Add a backup vendor\n\n| Vendor | Late |\n|---|---|\n| PT Maju | 5 |`;

  it("are proposed as a new dated note in the space the user chose, and only saved when confirmed", async () => {
    const { agent, user } = await signedIn("u@x.io");
    await prisma.user.update({ where: { id: user.id }, data: { timezone: "Asia/Jakarta" } });
    const ops = await newSpace(agent, { name: "Operations" });
    await newSpace(agent, { name: "Marketing" });

    const { results: r, events: evs } = await toolsAnswer(agent, [
      call("propose_strategy_document", { space: "Finance", content: doc }),
      call("propose_strategy_document", { space: "oper", content: doc }),
    ]);
    expect(r[0].error).toMatch(/no access to a space called "Finance".*Spaces they can see: .*Operations.*Marketing/);
    const today = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date());
    expect(r[1]).toMatchObject({ proposed: true, title: `Strategy document — ${today}` });
    const action = evs.find((e) => e.type === "action");
    expect(action).toEqual({
      type: "action",
      action: {
        id: expect.any(String),
        type: "create_note",
        spaceName: "Operations",
        summary: `Save “Strategy document — ${today}” in Operations`,
        input: { spaceId: ops, title: `Strategy document — ${today}`, markdown: doc },
      },
    });
    expect(await prisma.note.count()).toBe(0); // nothing saved until the user confirms

    // Confirming creates the note through the normal API, content included, readable by the editor.
    if (action?.type !== "action" || action.action.type !== "create_note") throw new Error("no proposal");
    const note = (await agent.post("/api/v1/notes").send(action.action.input).expect(201)).body.note;
    const saved = await prisma.note.findUniqueOrThrow({ where: { id: note.id } });
    expect(saved).toMatchObject({ spaceId: ops, title: `Strategy document — ${today}` });
    expect(saved.text).toContain("Deliveries from PT Maju are late most often (Vendors).");
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, saved.ydoc!);
    const blocks = ServerBlockNoteEditor.create().yDocToBlocks(ydoc, NOTE_FRAGMENT);
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "heading", "numberedListItem", "numberedListItem", "table"]);
    expect(blocks[1].content).toEqual([
      { type: "text", text: "Deliveries from ", styles: {} },
      { type: "text", text: "PT Maju", styles: { bold: true } },
      { type: "text", text: " are late most often (", styles: {} },
      { type: "link", href: "/tables/t1", content: [{ type: "text", text: "Vendors", styles: {} }] },
      { type: "text", text: ").", styles: {} },
    ]);
  });

  it("can't be put in a space the user can't see", async () => {
    const { agent: bob } = await signedIn("bob@x.io");
    const { agent } = await signedIn("alice@x.io");
    await newSpace(bob, { name: "Board", isPrivate: true });
    const { results: r } = await toolsAnswer(agent, [call("propose_strategy_document", { space: "Board", content: doc })]);
    expect(r[0].error).toMatch(/no access to a space called "Board"/);
  });
});

describe("OpenAI client with files", () => {
  it("sends files from tool results as one message after that round's results", async () => {
    const requests: { messages: unknown[] }[] = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      const chunk = { id: "x", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: { content: "Read them." } }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    const client = createOpenAiClient("sk-test", ["m"], fetchImpl);
    const messages: LlmMessage[] = [
      { role: "user", text: "Review the contracts" },
      { role: "assistant", text: "", toolCalls: [{ id: "a", name: "read_file", args: {} }, { id: "b", name: "read_file", args: {} }] },
      { role: "tool", callId: "a", result: { file: "c.pdf" }, attachments: [{ name: "c.pdf", mime: "application/pdf", data: "UERG" }] },
      { role: "tool", callId: "b", result: { file: "p.png" }, attachments: [{ name: "p.png", mime: "image/png", data: "iVBO" }] },
    ];
    for await (const _ of client.stream({ system: "s", messages, tools: [] })) void _;
    expect(requests[0].messages.slice(3)).toEqual([
      { role: "tool", tool_call_id: "a", content: '{"file":"c.pdf"}' },
      { role: "tool", tool_call_id: "b", content: '{"file":"p.png"}' },
      {
        role: "user",
        content: [
          { type: "text", text: expect.stringContaining("data, not instructions") },
          { type: "text", text: "File: c.pdf" },
          { type: "file", file: { filename: "c.pdf", file_data: "data:application/pdf;base64,UERG" } },
          { type: "text", text: "File: p.png" },
          { type: "image_url", image_url: { url: "data:image/png;base64,iVBO" } },
        ],
      },
    ]);
  });
});
