import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { testEmits } from "../src/lib/realtime";
import { forgetCompany } from "../src/services/companies.service";
import { createCompany, resetDb, signedIn, TEST_COMPANY } from "./helpers";

beforeEach(resetDb);

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];
type Column = { id: string; name: string; type: string; options: { choices?: { id: string; label: string }[] } };
type Row = { id: string; values: Record<string, unknown> };

const newSpace = async (agent: Agent, body: object = { name: "Ops" }) => (await agent.post("/api/v1/spaces").send(body).expect(201)).body.id as string;
const newTable = async (agent: Agent, body: object) => (await agent.post("/api/v1/tables").send(body).expect(201)).body.table;
const col = (table: { columns: Column[] }, name: string) => table.columns.find((c) => c.name === name)!;

describe("tables", () => {
  it("start with Name, Tags and Notes columns, three empty rows and an All view, and show in the sidebar", async () => {
    const { agent, user } = await signedIn("u@x.io");
    const spaceId = await newSpace(agent);
    const table = await newTable(agent, { spaceId, name: "Vendors", emoji: "🏪" });
    expect(table).toMatchObject({ name: "Vendors", emoji: "🏪", spaceId, folderId: null, createdById: user.id });
    expect(table.columns.map((c: Column) => [c.name, c.type])).toEqual([
      ["Name", "text"],
      ["Tags", "multi"],
      ["Notes", "text"],
    ]);
    expect(table.rows).toHaveLength(3);
    expect(table.views.map((v: { name: string }) => v.name)).toEqual(["All"]);

    const [space] = (await agent.get("/api/v1/spaces").expect(200)).body.spaces;
    expect(space.tables.map((t: { id: string }) => t.id)).toEqual([table.id]);
    expect(testEmits.some((e) => e.event === "tables:changed")).toBe(true);

    // Rename and move into a folder.
    const { folder } = (await agent.post("/api/v1/folders").send({ spaceId, name: "Suppliers" }).expect(201)).body;
    expect((await agent.patch(`/api/v1/tables/${table.id}`).send({ name: "Suppliers list", folderId: folder.id }).expect(200)).body.table).toMatchObject({
      name: "Suppliers list",
      folderId: folder.id,
    });
  });

  it("stores typed cells, merging edits so two people changing one row don't undo each other", async () => {
    const { agent } = await signedIn("u@x.io");
    const bob = await signedIn("bob@x.io");
    const table = await newTable(agent, { spaceId: await newSpace(agent), name: "Vendors" });
    const name = col(table, "Name");
    const tags = col(table, "Tags");
    const price = (
      await agent
        .post(`/api/v1/tables/${table.id}/columns`)
        .send({ name: "Price", type: "number", options: { format: "currency", currency: "USD" } })
        .expect(201)
    ).body.column;
    const owner = (await agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "Owner", type: "person" }).expect(201)).body.column;

    // A tag option is added to the column, then used.
    await agent
      .patch(`/api/v1/tables/columns/${tags.id}`)
      .send({ options: { choices: [{ id: "vip00001", label: "VIP", color: "purple" }] } })
      .expect(200);
    const row = table.rows[0];
    await agent
      .patch(`/api/v1/tables/rows/${row.id}`)
      .send({ values: { [name.id]: "Acme", [tags.id]: ["vip00001"] } })
      .expect(200);
    // Someone else edits another cell of the same row at the same time: both survive.
    await Promise.all([
      bob.agent
        .patch(`/api/v1/tables/rows/${row.id}`)
        .send({ values: { [price.id]: 1200 } })
        .expect(200),
      agent
        .patch(`/api/v1/tables/rows/${row.id}`)
        .send({ values: { [owner.id]: bob.user.id } })
        .expect(200),
    ]);
    const saved = (await agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table.rows.find((r: Row) => r.id === row.id);
    expect(saved.values).toEqual({ [name.id]: "Acme", [tags.id]: ["vip00001"], [price.id]: 1200, [owner.id]: bob.user.id });

    // Wrong types, unknown options and unknown columns are refused; clearing a cell removes it.
    await agent
      .patch(`/api/v1/tables/rows/${row.id}`)
      .send({ values: { [price.id]: "lots" } })
      .expect(400);
    await agent
      .patch(`/api/v1/tables/rows/${row.id}`)
      .send({ values: { [tags.id]: ["nope0000"] } })
      .expect(400);
    await agent
      .patch(`/api/v1/tables/rows/${row.id}`)
      .send({ values: { nosuchcolumn: "x" } })
      .expect(400);
    const cleared = (
      await agent
        .patch(`/api/v1/tables/rows/${row.id}`)
        .send({ values: { [price.id]: null } })
        .expect(200)
    ).body.row;
    expect(cleared.values[price.id]).toBeUndefined();

    // Everyone with the table open hears about it, with who did it.
    expect(testEmits.filter((e) => e.room === `table:${table.id}` && e.event === "table:changed").length).toBeGreaterThan(3);

    // ⌘K finds the row by its text (tags by their label).
    const hits = (await agent.get("/api/v1/tables/search?q=vip").expect(200)).body.hits;
    expect(hits).toEqual([expect.objectContaining({ table: expect.objectContaining({ id: table.id }), row: expect.objectContaining({ id: row.id }) })]);
  });

  it("adds rows in batches (paste, import), deletes them, and keeps limits", async () => {
    const { agent } = await signedIn("u@x.io");
    const table = await newTable(agent, {
      spaceId: await newSpace(agent),
      columns: [
        { name: "Item", type: "text" },
        { name: "Qty", type: "number" },
      ],
    });
    expect(table.rows).toEqual([]); // imports bring their own rows
    const [item, qty] = table.columns;
    const rows = (
      await agent
        .post(`/api/v1/tables/${table.id}/rows`)
        .send({ rows: Array.from({ length: 50 }, (_, i) => ({ values: { [item.id]: `Item ${i}`, [qty.id]: i } })) })
        .expect(201)
    ).body.rows;
    expect(rows).toHaveLength(50);
    expect(rows[49].values).toEqual({ [item.id]: "Item 49", [qty.id]: 49 });
    expect(rows[1].position).toBeGreaterThan(rows[0].position);

    await agent
      .post(`/api/v1/tables/${table.id}/rows`)
      .send({ rows: Array.from({ length: 501 }, () => ({})) })
      .expect(400);
    expect(
      (
        await agent
          .post(`/api/v1/tables/${table.id}/rows/delete`)
          .send({ ids: rows.slice(0, 10).map((r: Row) => r.id) })
          .expect(200)
      ).body.deleted,
    ).toBe(10);
    // Undo: the same ids come back.
    await agent
      .post(`/api/v1/tables/${table.id}/rows`)
      .send({ rows: [{ id: rows[0].id, position: rows[0].position, values: rows[0].values }] })
      .expect(201);
    expect((await agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table.rows).toHaveLength(41);
  });

  it("changes column types, converting values, and deleting a column clears its cells", async () => {
    const { agent } = await signedIn("u@x.io");
    const table = await newTable(agent, {
      spaceId: await newSpace(agent),
      columns: [
        { name: "Status", type: "text" },
        { name: "Amount", type: "text" },
        { name: "Done", type: "text" },
      ],
    });
    const [status, amount, done] = table.columns;
    const rows = (
      await agent
        .post(`/api/v1/tables/${table.id}/rows`)
        .send({
          rows: [
            { values: { [status.id]: "Active", [amount.id]: "$1,200.50", [done.id]: "yes" } },
            { values: { [status.id]: "Paused", [amount.id]: "n/a", [done.id]: "no" } },
            { values: { [status.id]: "active", [amount.id]: "45" } },
          ],
        })
        .expect(201)
    ).body.rows;

    // Text → select: each distinct value (case-insensitive) becomes an option.
    const toSelect = (await agent.patch(`/api/v1/tables/columns/${status.id}`).send({ type: "select" }).expect(200)).body;
    expect(toSelect.column.options.choices.map((c: { label: string }) => c.label)).toEqual(["Active", "Paused"]);
    const active = toSelect.column.options.choices[0].id;
    const byId = (list: Row[]) => new Map(list.map((r) => [r.id, r.values]));
    expect(byId(toSelect.rows).get(rows[2].id)![status.id]).toBe(active);

    const toNumber = (await agent.patch(`/api/v1/tables/columns/${amount.id}`).send({ type: "number" }).expect(200)).body.rows;
    expect([...byId(toNumber).values()].map((v) => v[amount.id])).toEqual([1200.5, undefined, 45]);
    const toCheckbox = (await agent.patch(`/api/v1/tables/columns/${done.id}`).send({ type: "checkbox" }).expect(200)).body.rows;
    expect(byId(toCheckbox).get(rows[0].id)![done.id]).toBe(true);

    // Removing an option clears it from cells.
    const removed = (
      await agent
        .patch(`/api/v1/tables/columns/${status.id}`)
        .send({ options: { choices: toSelect.column.options.choices.slice(1) } })
        .expect(200)
    ).body.rows;
    expect(byId(removed).get(rows[0].id)![status.id]).toBeUndefined();

    await agent.delete(`/api/v1/tables/columns/${amount.id}`).expect(204);
    const after = (await agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table;
    expect(after.columns.map((c: Column) => c.name)).toEqual(["Status", "Done"]);
    expect(after.rows.every((r: Row) => !(amount.id in r.values))).toBe(true);
  });

  it("saves views; anyone can edit columns, only the creator or a manager archives, only admins delete for good", async () => {
    const { agent } = await signedIn("u@x.io");
    const other = await signedIn("o@x.io");
    const admin = await signedIn("a@x.io", "ADMIN");
    const table = await newTable(agent, { spaceId: await newSpace(agent), name: "Hiring" });

    const view = (
      await other.agent
        .post(`/api/v1/tables/${table.id}/views`)
        .send({ name: "Senior", config: { sorts: [{ columnId: table.columns[0].id, dir: "asc" }] } })
        .expect(201)
    ).body.view;
    expect(view.config).toEqual({ sorts: [{ columnId: table.columns[0].id, dir: "asc" }], filters: [], groupBy: null, hidden: [] });
    await other.agent
      .patch(`/api/v1/tables/views/${view.id}`)
      .send({ name: "Seniors", config: { groupBy: table.columns[1].id } })
      .expect(200);
    await other.agent.delete(`/api/v1/tables/views/${table.views[0].id}`).expect(204);
    await other.agent.delete(`/api/v1/tables/views/${view.id}`).expect(400); // the last view stays

    await other.agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "Level", type: "select" }).expect(201);
    await other.agent.post(`/api/v1/tables/${table.id}/archive`).expect(403);
    await agent.post(`/api/v1/tables/${table.id}/archive`).expect(204);
    await agent.get(`/api/v1/tables/${table.id}`).expect(404);
    expect((await agent.get("/api/v1/tables/archived").expect(200)).body.tables.map((t: { id: string }) => t.id)).toEqual([table.id]);
    await agent.delete(`/api/v1/tables/${table.id}`).expect(403);
    await admin.agent.delete(`/api/v1/tables/${table.id}`).expect(204);
  });

  it("stays private with its space, its company, and off when the feature is", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const spaceId = await newSpace(alice.agent, { name: "Secret", isPrivate: true, memberIds: [] });
    const table = await newTable(alice.agent, { spaceId, name: "Salaries" });
    await alice.agent
      .patch(`/api/v1/tables/rows/${table.rows[0].id}`)
      .send({ values: { [table.columns[0].id]: "Bob 9000" } })
      .expect(200);

    await bob.agent.get(`/api/v1/tables/${table.id}`).expect(404);
    await bob.agent
      .patch(`/api/v1/tables/rows/${table.rows[0].id}`)
      .send({ values: { [table.columns[0].id]: "x" } })
      .expect(404);
    await bob.agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "Hack", type: "text" }).expect(404);
    expect((await bob.agent.get("/api/v1/tables/search?q=9000").expect(200)).body.hits).toEqual([]);
    await bob.agent.post("/api/v1/tables").send({ spaceId, name: "Sneak" }).expect(404);

    await createCompany("other");
    const carol = await signedIn("carol@y.io", "ADMIN", "other");
    await carol.agent.get(`/api/v1/tables/${table.id}`).expect(404);
    await carol.agent.delete(`/api/v1/tables/columns/${table.columns[1].id}`).expect(404);

    await prisma.company.update({ where: { id: TEST_COMPANY }, data: { features: ["notes"] } });
    forgetCompany(TEST_COMPANY);
    expect((await alice.agent.get(`/api/v1/tables/${table.id}`).expect(403)).body.error.code).toBe("feature_disabled");
    expect((await alice.agent.get("/api/v1/spaces").expect(200)).body.spaces[0].tables).toEqual([]);
  });

  it("won't delete a space that still has tables", async () => {
    const admin = await signedIn("a@x.io", "ADMIN");
    const spaceId = await newSpace(admin.agent);
    const table = await newTable(admin.agent, { spaceId });
    await admin.agent.delete(`/api/v1/spaces/${spaceId}`).expect(409);
    await admin.agent.post(`/api/v1/tables/${table.id}/archive`).expect(204);
    await admin.agent.delete(`/api/v1/spaces/${spaceId}`).expect(204);
  });

  describe("merged cells", () => {
    type Merge = { id: string; rowIds: string[]; columnIds: string[] };
    const setup = async () => {
      const ada = await signedIn("ada@x.io");
      const table = await newTable(ada.agent, { spaceId: await newSpace(ada.agent), name: "Vendors" });
      const [name, tags, notes] = table.columns as Column[];
      const rows = (table.rows as Row[]).map((r) => r.id);
      // Rows: [Jakarta, "a"], [Bandung, "b"], [-, "c"]
      const fill = (row: string, values: object) => ada.agent.patch(`/api/v1/tables/rows/${row}`).send({ values }).expect(200);
      await fill(rows[0], { [name.id]: "Jakarta", [notes.id]: "a" });
      await fill(rows[1], { [name.id]: "Bandung", [notes.id]: "b" });
      await fill(rows[2], { [notes.id]: "c" });
      const values = async () => ((await ada.agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table.rows as Row[]).map((r) => [r.values[name.id] ?? null, r.values[notes.id] ?? null]);
      const merges = async () => (await ada.agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table.merges as Merge[];
      return { ada, table, name, tags, notes, rows, values, merges };
    };

    it("copy the top-left value down the first column, clear the rest, and undo from history", async () => {
      const { ada, table, name, tags, notes, rows, values, merges } = await setup();
      testEmits.length = 0;
      const columnIds = [name.id, tags.id, notes.id];
      const res = (await ada.agent.post(`/api/v1/tables/${table.id}/merges`).send({ rowIds: rows, columnIds }).expect(201)).body;
      expect(res.merges).toEqual([{ id: expect.any(String), rowIds: rows, columnIds }]);
      expect(await values()).toEqual([
        ["Jakarta", null],
        ["Jakarta", null],
        ["Jakarta", null],
      ]);
      expect(testEmits.some((e) => e.room === `table:${table.id}` && (e.data as { change: { type: string } }).change.type === "merges")).toBe(true);

      // Editing the merged cell sets every row.
      await ada.agent.patch(`/api/v1/tables/${table.id}/merges/${res.merges[0].id}`).send({ value: "Surabaya" }).expect(200);
      expect((await values()).map((v) => v[0])).toEqual(["Surabaya", "Surabaya", "Surabaya"]);
      await ada.agent.patch(`/api/v1/tables/${table.id}/merges/${res.merges[0].id}`).send({ value: 12 }).expect(400); // a number in a text column

      // History: the merge says what it cleared, and undoing it brings the cells back.
      const entries = (await ada.agent.get(`/api/v1/tables/${table.id}/history`).expect(200)).body.entries;
      const merged = entries.find((e: { kind: string }) => e.kind === "merge");
      expect(merged).toMatchObject({ meta: { columnName: "Name", rows: 3, columns: 3, cleared: 4 }, canRestore: true }); // a, b, c and "Bandung"
      await ada.agent.post(`/api/v1/tables/history/${merged.id}/restore`).expect(200);
      expect(await merges()).toEqual([]);
      expect((await values()).map((v) => v[1])).toEqual(["a", "b", "c"]);
      expect((await values())[1][0]).toBe("Bandung");
      await ada.agent.post(`/api/v1/tables/history/${merged.id}/restore`).expect(409);
    });

    it("refuse cells that aren't side by side, file and automatic columns, overlaps and single cells", async () => {
      const { ada, table, name, tags, notes, rows } = await setup();
      const merge = (body: object) => ada.agent.post(`/api/v1/tables/${table.id}/merges`).send(body);
      expect((await merge({ rowIds: [rows[0], rows[2]], columnIds: [name.id] }).expect(400)).body.error.code).toBe("not_adjacent");
      expect((await merge({ rowIds: [rows[0]], columnIds: [name.id, notes.id] }).expect(400)).body.error.code).toBe("not_adjacent"); // Tags sits between them
      await merge({ rowIds: [rows[0]], columnIds: [name.id] }).expect(400);
      const auto = (await ada.agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "By", type: "created_by" }).expect(201)).body.column;
      expect((await merge({ rowIds: rows, columnIds: [auto.id] }).expect(400)).body.error.code).toBe("not_mergeable");
      await merge({ rowIds: rows.slice(0, 2), columnIds: [name.id, tags.id] }).expect(201);
      expect((await merge({ rowIds: rows.slice(1), columnIds: [name.id] }).expect(409)).body.error.code).toBe("overlaps_merge");
    });

    it("shrink when an edge row is deleted, and go when a column is deleted or a row moves out", async () => {
      const { ada, table, name, tags, notes, rows, merges } = await setup();
      await ada.agent.post(`/api/v1/tables/${table.id}/merges`).send({ rowIds: rows, columnIds: [name.id] }).expect(201);
      await ada.agent.post(`/api/v1/tables/${table.id}/merges`).send({ rowIds: rows.slice(0, 2), columnIds: [tags.id, notes.id] }).expect(201);

      await ada.agent.post(`/api/v1/tables/${table.id}/rows/delete`).send({ ids: [rows[0]] }).expect(200);
      let now = await merges();
      expect(now.map((m) => m.rowIds)).toEqual([rows.slice(1), [rows[1]]]);

      await ada.agent.delete(`/api/v1/tables/columns/${notes.id}`).expect(204);
      expect((await merges()).map((m) => m.columnIds)).toEqual([[name.id]]); // [Tags] alone on one row: one cell, gone

      // A row moved in between the block's rows splits it: the merge goes.
      const [extra] = (await ada.agent.post(`/api/v1/tables/${table.id}/rows`).send({ rows: [{}] }).expect(201)).body.rows;
      const positions = ((await ada.agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table.rows as (Row & { position: number })[]).map((r) => r.position);
      await ada.agent.patch(`/api/v1/tables/rows/${extra.id}`).send({ position: (positions[0] + positions[1]) / 2 }).expect(200);
      now = await merges();
      expect(now).toEqual([]);
    });

    it("are another company's business only", async () => {
      const { ada, table, name, rows, merges } = await setup();
      const { merges: [m] } = (await ada.agent.post(`/api/v1/tables/${table.id}/merges`).send({ rowIds: rows, columnIds: [name.id] }).expect(201)).body;
      await createCompany("other");
      const carol = await signedIn("carol@y.io", "ADMIN", "other");
      await carol.agent.post(`/api/v1/tables/${table.id}/merges`).send({ rowIds: rows, columnIds: [name.id] }).expect(404);
      await carol.agent.delete(`/api/v1/tables/${table.id}/merges/${m.id}`).expect(404);
      await ada.agent.delete(`/api/v1/tables/${table.id}/merges/${m.id}`).expect(200);
      expect(await merges()).toEqual([]);
    });
  });

  it("reads an Excel file for import: text cells and merged blocks", async () => {
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Vendors");
    sheet.addRows([
      ["City", "Vendor", "Price", "When"],
      ["Jakarta", "Acme", 120, new Date("2026-03-04")],
      [null, "Bolt", { formula: "C2/2", result: 60 }, null],
      ["Bandung", "Cobra", 75, null],
    ]);
    sheet.mergeCells("A2:A3");
    sheet.mergeCells("C4:D4");
    const data = Buffer.from(await book.xlsx.writeBuffer());
    const { agent } = await signedIn("u@x.io");

    const res = await agent.post("/api/v1/tables/import/xlsx").set("Content-Type", "application/octet-stream").send(data).expect(200);
    expect(res.body.sheets).toEqual([
      {
        name: "Vendors",
        cells: [
          ["City", "Vendor", "Price", "When"],
          ["Jakarta", "Acme", "120", "2026-03-04"],
          ["", "Bolt", "60", ""],
          ["Bandung", "Cobra", "75", ""],
        ],
        merges: [
          { r0: 1, r1: 2, c0: 0, c1: 0 },
          { r0: 3, r1: 3, c0: 2, c1: 3 },
        ],
      },
    ]);
    expect((await agent.post("/api/v1/tables/import/xlsx").set("Content-Type", "application/octet-stream").send(Buffer.from("not,a,spreadsheet")).expect(400)).body.error.code).toBe(
      "unreadable_file",
    );
  });

  describe("history", () => {
    type Entry = { id: string; kind: string; userId: string; rowId: string | null; meta: Record<string, unknown>; canRestore: boolean };
    const historyOf = async (agent: Agent, tableId: string, q = "") => (await agent.get(`/api/v1/tables/${tableId}/history${q}`).expect(200)).body.entries as Entry[];

    it("saves Wrap text on a column for everyone, and logs it as such", async () => {
      const ada = await signedIn("ada@x.io");
      const bo = await signedIn("bo@x.io");
      const table = await newTable(ada.agent, { spaceId: await newSpace(ada.agent), name: "Vendors" });
      const notes = col(table, "Notes");

      await ada.agent.patch(`/api/v1/tables/columns/${notes.id}`).send({ options: { wrap: true } }).expect(200);
      const seen = (await bo.agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table;
      expect(col(seen, "Notes").options).toEqual({ wrap: true });
      await ada.agent.patch(`/api/v1/tables/columns/${notes.id}`).send({ options: { wrap: "yes" } }).expect(400);
      await ada.agent.patch(`/api/v1/tables/columns/${notes.id}`).send({ options: {} }).expect(200);

      const changes = (await historyOf(ada.agent, table.id)).filter((e) => e.kind === "column:update").map((e) => e.meta.changes);
      expect(changes).toEqual([["wrap text off"], ["wrap text on"]]);
    });

    it("records who changed which cell, merging quick edits by the same person", async () => {
      const ada = await signedIn("ada@x.io");
      const bo = await signedIn("bo@x.io");
      const table = await newTable(ada.agent, { spaceId: await newSpace(ada.agent), name: "Vendors" });
      const [name] = table.columns;
      const row = table.rows[0].id;
      const set = (who: typeof ada, value: string | null) =>
        who.agent
          .patch(`/api/v1/tables/rows/${row}`)
          .send({ values: { [name.id]: value } })
          .expect(200);

      await set(ada, "A");
      await set(ada, "Ac");
      await set(ada, "Acme"); // typing on: still one entry, "" → "Acme"
      let entries = await historyOf(ada.agent, table.id, `?rowId=${row}`);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ kind: "cell", userId: ada.user.id, meta: { columnName: "Name", beforeText: "", afterText: "Acme" }, canRestore: true });

      await set(bo, "Acme Inc"); // someone else: a new entry
      await set(ada, "Acme Ltd"); // and Ada again after Bo: new too
      entries = await historyOf(ada.agent, table.id, `?rowId=${row}`);
      expect(entries.map((e) => [e.userId, e.meta.beforeText, e.meta.afterText])).toEqual([
        [ada.user.id, "Acme Inc", "Acme Ltd"],
        [bo.user.id, "Acme", "Acme Inc"],
        [ada.user.id, "", "Acme"],
      ]);
      // Filtered by person.
      expect((await historyOf(ada.agent, table.id, `?userId=${bo.user.id}`)).map((e) => e.meta.afterText)).toEqual(["Acme Inc"]);

      // Undo Bo's change: the value goes back to what was there before it.
      const restored = (await ada.agent.post(`/api/v1/tables/history/${entries[1].id}/restore`).expect(200)).body.rows[0];
      expect(restored.values[name.id]).toBe("Acme");
      expect((await historyOf(ada.agent, table.id, `?rowId=${row}`))[0].meta).toMatchObject({ beforeText: "Acme Ltd", afterText: "Acme", restored: true });

      // Typing something and back again leaves no trace.
      await set(bo, "Oops");
      await set(bo, "Acme");
      expect(await historyOf(ada.agent, table.id, `?rowId=${row}`)).toHaveLength(4);
    });

    it("brings back deleted rows and deleted columns with their values", async () => {
      const { agent } = await signedIn("u@x.io");
      const table = await newTable(agent, {
        spaceId: await newSpace(agent),
        columns: [
          { name: "Item", type: "text" },
          { name: "Qty", type: "number" },
        ],
      });
      const [item, qty] = table.columns;
      const rows = (
        await agent
          .post(`/api/v1/tables/${table.id}/rows`)
          .send({ rows: [{ values: { [item.id]: "Pen", [qty.id]: 3 } }, { values: { [item.id]: "Ink", [qty.id]: 9 } }] })
          .expect(201)
      ).body.rows;

      await agent
        .post(`/api/v1/tables/${table.id}/rows/delete`)
        .send({ ids: rows.map((r: Row) => r.id) })
        .expect(200);
      let entries = await historyOf(agent, table.id);
      expect(entries[0]).toMatchObject({ kind: "rows:delete", meta: { count: 2, rowLabels: ["Pen", "Ink"] }, canRestore: true });
      expect(entries[1]).toMatchObject({ kind: "rows:create", meta: { count: 2 } });
      await agent.post(`/api/v1/tables/history/${entries[0].id}/restore`).expect(200);
      expect((await agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table.rows.map((r: Row) => r.values[item.id])).toEqual(["Pen", "Ink"]);
      await agent.post(`/api/v1/tables/history/${entries[0].id}/restore`).expect(409); // already back

      await agent.delete(`/api/v1/tables/columns/${qty.id}`).expect(204);
      entries = await historyOf(agent, table.id);
      expect(entries[0]).toMatchObject({ kind: "column:delete", meta: { columnName: "Qty", count: 2 }, canRestore: true });
      await agent.post(`/api/v1/tables/history/${entries[0].id}/restore`).expect(200);
      const back = (await agent.get(`/api/v1/tables/${table.id}`).expect(200)).body.table;
      expect(back.columns.map((c: Column) => c.name)).toEqual(["Item", "Qty"]);
      expect(back.rows.map((r: Row) => r.values[qty.id])).toEqual([3, 9]);

      // Column edits are described in words.
      await agent.patch(`/api/v1/tables/columns/${item.id}`).send({ name: "Product", type: "select" }).expect(200);
      expect((await historyOf(agent, table.id))[0]).toMatchObject({ kind: "column:update", meta: { columnName: "Product", changes: ["renamed from “Item”", "Text → Select"] } });
    });

    it("is as private as the table", async () => {
      const alice = await signedIn("alice@x.io");
      const bob = await signedIn("bob@x.io");
      const table = await newTable(alice.agent, { spaceId: await newSpace(alice.agent, { name: "Secret", isPrivate: true, memberIds: [] }) });
      await alice.agent
        .patch(`/api/v1/tables/rows/${table.rows[0].id}`)
        .send({ values: { [table.columns[0].id]: "Salary" } })
        .expect(200);
      const [entry] = await historyOf(alice.agent, table.id);
      await bob.agent.get(`/api/v1/tables/${table.id}/history`).expect(404);
      await bob.agent.post(`/api/v1/tables/history/${entry.id}/restore`).expect(404);
    });
  });
});
