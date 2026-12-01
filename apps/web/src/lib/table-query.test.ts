import { describe, expect, it } from "vitest";
import type { ColumnDTO, RowDTO, ViewConfig } from "@orbit/shared";
import { applyView, cellText, groupRows, sortRows } from "./table-query";
import { guessNumberFormat, guessType, parseDate, parseDelimited, parseNumber, tableToCsv, valueFromText } from "./table-csv";

const col = (id: string, type: ColumnDTO["type"], options: ColumnDTO["options"] = {}): ColumnDTO => ({ id, name: id, type, position: 0, width: 180, options });
let n = 0;
const row = (values: RowDTO["values"], extra: Partial<RowDTO> = {}): RowDTO => ({
  id: `r${++n}`,
  position: n,
  values,
  createdById: "u1",
  updatedById: "u1",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...extra,
});
const people = new Map([
  ["u1", { name: "Ada", email: "ada@x.io" }],
  ["u2", { name: "Bo", email: "bo@x.io" }],
]);
const view = (v: Partial<ViewConfig>): ViewConfig => ({ sorts: [], filters: [], groupBy: null, hidden: [], ...v });

const status = col("status", "select", {
  choices: [
    { id: "todo", label: "To do", color: "gray" },
    { id: "live", label: "Live", color: "green" },
  ],
});
const name = col("name", "text");
const price = col("price", "number", { format: "currency", currency: "USD" });
const tags = col("tags", "multi", { choices: [{ id: "vip", label: "VIP", color: "purple" }] });
const due = col("due", "date");
const owner = col("owner", "person");
const done = col("done", "checkbox");
const columns = [name, status, price, tags, due, owner, done];

const rows = [
  row({ name: "beta", status: "live", price: 20, tags: ["vip"], due: "2026-03-01", owner: "u2" }),
  row({ name: "Alpha", status: "todo", price: 5, due: "2026-01-15", done: true }),
  row({ name: "gamma", price: 100 }),
  row({ name: "item 10", status: "live" }),
  row({ name: "item 9" }),
];

describe("table views", () => {
  it("searches across every cell's text (option labels, people's names)", () => {
    expect(applyView(rows, columns, view({}), "vip", people).map((r) => r.values.name)).toEqual(["beta"]);
    expect(applyView(rows, columns, view({}), "bo", people).map((r) => r.values.name)).toEqual(["beta"]);
    expect(applyView(rows, columns, view({}), "  ", people)).toHaveLength(5);
  });

  it("filters with every condition (all must match)", () => {
    const names = (filters: ViewConfig["filters"]) => applyView(rows, columns, view({ filters }), "", people).map((r) => r.values.name);
    expect(names([{ columnId: "status", op: "is", value: "live" }])).toEqual(["beta", "item 10"]);
    expect(names([{ columnId: "status", op: "empty" }])).toEqual(["gamma", "item 9"]);
    expect(names([{ columnId: "price", op: "gt", value: 10 }])).toEqual(["beta", "gamma"]);
    expect(names([{ columnId: "due", op: "before", value: "2026-02-01" }])).toEqual(["Alpha"]);
    expect(names([{ columnId: "tags", op: "contains", value: "vip" }])).toEqual(["beta"]);
    expect(names([{ columnId: "done", op: "checked" }])).toEqual(["Alpha"]);
    expect(
      names([
        { columnId: "name", op: "contains", value: "ITEM" },
        { columnId: "status", op: "is_not", value: "live" },
      ]),
    ).toEqual(["item 9"]);
    expect(names([{ columnId: "name", op: "contains", value: "" }])).toHaveLength(5); // still being set up: hides nothing
    expect(names([{ columnId: "gone", op: "empty" }])).toHaveLength(5); // deleted column
  });

  it("sorts by type (numbers, natural text, option order), with empty cells always last", () => {
    const sorted = (sorts: ViewConfig["sorts"]) => sortRows(rows, columns, sorts, people).map((r) => r.values.name);
    expect(sorted([{ columnId: "name", dir: "asc" }])).toEqual(["Alpha", "beta", "gamma", "item 9", "item 10"]);
    expect(sorted([{ columnId: "price", dir: "desc" }])).toEqual(["gamma", "beta", "Alpha", "item 10", "item 9"]);
    expect(
      sorted([
        { columnId: "status", dir: "asc" },
        { columnId: "name", dir: "desc" },
      ]),
    ).toEqual(["Alpha", "item 10", "beta", "item 9", "gamma"]);
    expect(sorted([])).toEqual(["beta", "Alpha", "gamma", "item 10", "item 9"]); // their own order
  });

  it("groups by a select in option order, with the empty group last", () => {
    const groups = groupRows(rows, status, people);
    expect(groups.map((g) => [g.label, g.rows.length])).toEqual([
      ["To do", 1],
      ["Live", 2],
      ["No status", 2],
    ]);
    expect(groupRows(rows, done, people).map((g) => [g.label, g.rows.length])).toEqual([
      ["Checked", 1],
      ["Not checked", 4],
    ]);
  });

  it("shows cells as text", () => {
    expect(cellText(price, 1200.5, people)).toMatch(/1,200\.50/);
    expect(cellText(tags, ["vip", "gone"], people)).toBe("VIP");
    expect(cellText(owner, "u2", people)).toBe("Bo");
  });
});

describe("files cells", () => {
  const docs = col("docs", "files");
  const contract = { id: "f1", name: "Contract PT Maju.pdf", size: 1200, mime: "application/pdf" };
  const withFiles = [row({ name: "a", docs: [contract] }), row({ name: "b" })];

  it("read as their file names: search, filters and copy", () => {
    expect(cellText(docs, [contract, { ...contract, id: "f2", name: "photo.jpg" }], people)).toBe("Contract PT Maju.pdf, photo.jpg");
    expect(applyView(withFiles, [name, docs], view({}), "maju", people).map((r) => r.values.name)).toEqual(["a"]);
    const names = (filters: ViewConfig["filters"]) => applyView(withFiles, [name, docs], view({ filters }), "", people).map((r) => r.values.name);
    expect(names([{ columnId: "docs", op: "contains", value: "contract" }])).toEqual(["a"]);
    expect(names([{ columnId: "docs", op: "empty" }])).toEqual(["b"]);
  });

  it("are never filled from typed or pasted text", () => {
    expect(valueFromText(docs, "Contract PT Maju.pdf", people)).toBeNull();
  });
});

describe("spreadsheet text", () => {
  it("parses CSV and TSV with quotes, line breaks and the right separator", () => {
    expect(parseDelimited('Name,Notes\n"Acme, Inc","said ""hi""\nthen left"\nBeta,\n')).toEqual([
      ["Name", "Notes"],
      ["Acme, Inc", 'said "hi"\nthen left'],
      ["Beta", ""],
    ]);
    expect(parseDelimited("a\tb\r\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseDelimited("a;b\n1;2")[1]).toEqual(["1", "2"]);
  });

  it("round-trips through CSV export", () => {
    const csv = tableToCsv([name, price], [row({ name: 'Say "hi", ok', price: 1200.5 })], people);
    expect(parseDelimited(csv)).toEqual([
      ["name", "price"],
      ['Say "hi", ok', "1200.5"],
    ]);
  });

  it("reads numbers and dates the way people write them", () => {
    expect(parseNumber("$1,200.50")).toBe(1200.5);
    expect(parseNumber("Rp 1.500.000")).toBe(1500000);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("45%")).toBe(45);
    expect(parseNumber("n/a")).toBeNull();
    expect(parseDate("2026-3-5")).toBe("2026-03-05");
    expect(parseDate("March 5, 2026")).toBe("2026-03-05");
    expect(parseDate("42")).toBeNull();
  });

  it("guesses column types for an import", () => {
    expect(guessType(["12", "4.5", ""])).toBe("number");
    expect(guessType(["2026-01-01", "2026-02-03"])).toBe("date");
    expect(guessType(["yes", "no", "yes"])).toBe("checkbox");
    expect(guessType(["Active", "Paused", "Active", "Active"])).toBe("select");
    expect(guessType(["a, b", "b", "a, c", "c, b"])).toBe("multi");
    expect(guessType(["https://a.io", "http://b.io/x"])).toBe("url");
    expect(guessType(["Long unique text one", "Another"])).toBe("text");
    expect(guessType(["007", "008"])).toBe("text"); // codes with leading zeros stay text
    expect(guessNumberFormat(["$5", "$10"])).toEqual({ format: "currency", currency: "USD" });
  });

  it("turns typed or pasted text into a cell value, adding missing options", () => {
    const added: { id: string; label: string }[] = [];
    expect(valueFromText(status, "live", people, added as never)).toBe("live");
    const id = valueFromText(status, "Blocked", people, added as never);
    expect(added.map((c) => c.label)).toEqual(["Blocked"]);
    expect(valueFromText(status, "blocked", people, added as never)).toBe(id); // reused, not duplicated
    expect(valueFromText(tags, "VIP, New", people, added as never)).toHaveLength(2);
    expect(valueFromText(owner, "ada@x.io", people)).toBe("u1");
    expect(valueFromText(done, "✓", people)).toBe(true);
    expect(valueFromText(name, "  ", people)).toBeNull();
  });
});
