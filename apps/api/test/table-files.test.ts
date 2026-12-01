import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_MAX_BYTES } from "@orbit/shared";
import { prisma } from "../src/lib/prisma";
import { contentDisposition, setStorageForTests, type Storage } from "../src/lib/storage";
import { forgetCompany } from "../src/services/companies.service";
import { sweepRemovedFiles } from "../src/services/table-files.service";
import { asSystem } from "../src/lib/tenant";
import { createCompany, resetDb, signedIn, TEST_COMPANY } from "./helpers";

type Agent = Awaited<ReturnType<typeof signedIn>>["agent"];
type FileRef = { id: string; name: string; size: number; mime: string };

/** Storage in memory: "uploading" is putting a size under the key the upload link points at. */
function fakeStorage() {
  const objects = new Map<string, number>();
  const removed: string[] = [];
  const storage: Storage = {
    uploadUrl: async (key, mime) => `https://r2.test/upload/${key}?type=${encodeURIComponent(mime)}`,
    downloadUrl: async (key, { name, inline }) => `https://r2.test/get/${key}?disposition=${encodeURIComponent(contentDisposition(name, inline))}`,
    size: async (key) => objects.get(key) ?? null,
    read: async (key) => Buffer.alloc(objects.get(key) ?? 0),
    remove: async (keys) => {
      for (const k of keys) objects.delete(k);
      removed.push(...keys);
    },
  };
  const upload = (uploadUrl: string, size: number) => objects.set(decodeURIComponent(new URL(uploadUrl).pathname.replace("/upload/", "")), size);
  return { storage, objects, removed, upload };
}

let store: ReturnType<typeof fakeStorage>;
beforeEach(async () => {
  await resetDb();
  store = fakeStorage();
  setStorageForTests(store.storage);
});
afterEach(() => setStorageForTests(undefined));

const newSpace = async (agent: Agent, body: object = { name: "Ops" }) => (await agent.post("/api/v1/spaces").send(body).expect(201)).body.id as string;
async function tableWithFiles(agent: Agent, space?: object) {
  const spaceId = await newSpace(agent, space);
  const table = (await agent.post("/api/v1/tables").send({ spaceId, name: "Contracts" }).expect(201)).body.table;
  const column = (await agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "Documents", type: "files" }).expect(201)).body.column;
  return { table, column, rowId: table.rows[0].id as string };
}
/** The whole upload, as the browser does it: start, PUT the bytes, confirm. */
async function uploadFile(agent: Agent, tableId: string, file: { name: string; size: number; mime: string }): Promise<FileRef> {
  const start = (await agent.post(`/api/v1/tables/${tableId}/files`).send(file).expect(201)).body;
  store.upload(start.uploadUrl, file.size);
  return (await agent.post(`/api/v1/tables/files/${start.file.id}/complete`).expect(200)).body.file;
}

describe("files in table cells", () => {
  it("upload straight to storage, go in a cell once confirmed, and open through a short-lived link", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table, column, rowId } = await tableWithFiles(agent);

    const start = (await agent.post(`/api/v1/tables/${table.id}/files`).send({ name: "Contract – PT Maju.pdf", size: 120_000, mime: "application/pdf" }).expect(201)).body;
    expect(start.file).toMatchObject({ name: "Contract – PT Maju.pdf", size: 120_000, mime: "application/pdf" });
    expect(start.uploadUrl).toContain(`/upload/${TEST_COMPANY}/tables/${table.id}/${start.file.id}`);

    // Not in a cell before it's confirmed, and not confirmed before the bytes arrived.
    await agent.patch(`/api/v1/tables/rows/${rowId}`).send({ values: { [column.id]: [start.file] } }).expect(400);
    expect((await agent.post(`/api/v1/tables/files/${start.file.id}/complete`).expect(409)).body.error.code).toBe("upload_missing");

    store.upload(start.uploadUrl, 118_500); // the real size wins over what the browser said
    const file = (await agent.post(`/api/v1/tables/files/${start.file.id}/complete`).expect(200)).body.file;
    expect(file.size).toBe(118_500);
    const row = (await agent.patch(`/api/v1/tables/rows/${rowId}`).send({ values: { [column.id]: [file] } }).expect(200)).body.row;
    expect(row.values[column.id]).toEqual([file]);

    // Opening redirects to storage: PDFs open in the browser, ?download=1 saves them, names kept.
    const open = await agent.get(`/api/v1/tables/files/${file.id}`).expect(302);
    expect(decodeURIComponent(open.headers.location)).toContain(`inline; filename="Contract _ PT Maju.pdf"; filename*=UTF-8''Contract%20%E2%80%93%20PT%20Maju.pdf`);
    expect(open.headers["cache-control"]).toMatch(/^private/);
    expect(decodeURIComponent((await agent.get(`/api/v1/tables/files/${file.id}?download=1`).expect(302)).headers.location)).toContain("attachment;");

    // Files that browsers shouldn't open themselves are always downloads.
    const page = await uploadFile(agent, table.id, { name: "page.html", size: 10, mime: "text/html" });
    expect(decodeURIComponent((await agent.get(`/api/v1/tables/files/${page.id}`).expect(302)).headers.location)).toContain("attachment;");

    // Searchable and readable in history by name.
    expect((await agent.get(`/api/v1/tables/search?q=maju`).expect(200)).body.hits).toHaveLength(1);
    const { entries } = (await agent.get(`/api/v1/tables/${table.id}/history?rowId=${rowId}`).expect(200)).body;
    expect(entries[0].meta).toMatchObject({ columnName: "Documents", afterText: "Contract – PT Maju.pdf" });
  });

  it("only take this table's own files, exactly as stored", async () => {
    const { agent } = await signedIn("u@x.io");
    const a = await tableWithFiles(agent);
    const b = await tableWithFiles(agent);
    const file = await uploadFile(agent, a.table.id, { name: "a.png", size: 10, mime: "image/png" });

    const put = (t: typeof a, value: unknown) => agent.patch(`/api/v1/tables/rows/${t.rowId}`).send({ values: { [t.column.id]: value } });
    expect((await put(b, [file]).expect(400)).body.error.code).toBe("invalid_file"); // another table's file
    await put(a, [{ ...file, name: "renamed.png" }]).expect(400); // edited metadata
    await put(a, [{ ...file, id: "nope" }]).expect(400);
    await put(a, Array.from({ length: 21 }, () => file)).expect(400); // too many per cell
    await put(a, [file]).expect(200);

    // Batches check every row, not just the last one.
    await agent
      .post(`/api/v1/tables/${b.table.id}/rows`)
      .send({ rows: [{ values: { [b.column.id]: [file] } }, { values: {} }] })
      .expect(400);
  });

  it("refuse files over the limit, even when the browser said otherwise", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table } = await tableWithFiles(agent);
    await agent
      .post(`/api/v1/tables/${table.id}/files`)
      .send({ name: "big.zip", size: FILE_MAX_BYTES + 1, mime: "application/zip" })
      .expect(400);

    const start = (await agent.post(`/api/v1/tables/${table.id}/files`).send({ name: "small.zip", size: 10, mime: "application/zip" }).expect(201)).body;
    store.upload(start.uploadUrl, FILE_MAX_BYTES + 1);
    expect((await agent.post(`/api/v1/tables/files/${start.file.id}/complete`).expect(400)).body.error.code).toBe("file_too_large");
    expect(store.objects.size).toBe(0);
    expect(await prisma.dataFile.count()).toBe(0);
  });

  it("are as private as the table", async () => {
    const alice = await signedIn("alice@x.io");
    const bob = await signedIn("bob@x.io");
    const { table } = await tableWithFiles(alice.agent, { name: "Secret", isPrivate: true, memberIds: [] });
    const file = await uploadFile(alice.agent, table.id, { name: "salary.xlsx", size: 10, mime: "application/vnd.ms-excel" });

    await bob.agent.get(`/api/v1/tables/files/${file.id}`).expect(404);
    await bob.agent.post(`/api/v1/tables/${table.id}/files`).send({ name: "x.txt", size: 1, mime: "text/plain" }).expect(404);
    await createCompany("other");
    const carol = await signedIn("carol@y.io", "ADMIN", "other");
    await carol.agent.get(`/api/v1/tables/files/${file.id}`).expect(404);
  });

  it("come back with history after being removed, and are deleted with the table", async () => {
    const admin = await signedIn("a@x.io", "ADMIN");
    const { table, column, rowId } = await tableWithFiles(admin.agent);
    const file = await uploadFile(admin.agent, table.id, { name: "photo.jpg", size: 10, mime: "image/jpeg" });
    await admin.agent.patch(`/api/v1/tables/rows/${rowId}`).send({ values: { [column.id]: [file] } }).expect(200);
    await prisma.dataChange.updateMany({ data: { updatedAt: new Date(Date.now() - 10 * 60_000) } }); // not merged with the next edit
    await admin.agent.patch(`/api/v1/tables/rows/${rowId}`).send({ values: { [column.id]: null } }).expect(200);

    const [removal] = (await admin.agent.get(`/api/v1/tables/${table.id}/history?rowId=${rowId}`).expect(200)).body.entries;
    expect(removal.meta).toMatchObject({ beforeText: "photo.jpg", afterText: "" });
    const restored = (await admin.agent.post(`/api/v1/tables/history/${removal.id}/restore`).expect(200)).body.rows[0];
    expect(restored.values[column.id]).toEqual([file]);

    await admin.agent.post(`/api/v1/tables/${table.id}/archive`).expect(204);
    await admin.agent.delete(`/api/v1/tables/${table.id}`).expect(204);
    expect(store.removed).toEqual([`${TEST_COMPANY}/tables/${table.id}/${file.id}`]);
    expect(await prisma.dataFile.count()).toBe(0);
  });

  it("are deleted from storage 30 days after they're in no cell, unless Undo brings them back first", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table, column, rowId } = await tableWithFiles(agent);
    const keep = await uploadFile(agent, table.id, { name: "keep.pdf", size: 10, mime: "application/pdf" });
    const drop = await uploadFile(agent, table.id, { name: "drop.pdf", size: 10, mime: "application/pdf" });
    const back = await uploadFile(agent, table.id, { name: "back.pdf", size: 10, mime: "application/pdf" });
    const cell = (value: unknown) => agent.patch(`/api/v1/tables/rows/${rowId}`).send({ values: { [column.id]: value } }).expect(200);
    const day = 24 * 60 * 60_000;
    const sweep = (daysFromNow: number) => asSystem(() => sweepRemovedFiles(new Date(Date.now() + daysFromNow * day)));
    const detached = async () =>
      Object.fromEntries((await prisma.dataFile.findMany({ orderBy: { name: "asc" } })).map((f) => [f.name, f.detachedAt !== null]));

    await cell([keep, drop, back]);
    await sweep(0);
    expect(await detached()).toEqual({ "back.pdf": false, "drop.pdf": false, "keep.pdf": false });

    // Removed today: noted, not deleted.
    await prisma.dataChange.updateMany({ data: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
    await cell([keep]);
    await sweep(0);
    expect(await detached()).toEqual({ "back.pdf": true, "drop.pdf": true, "keep.pdf": false });

    // Undo after 10 days brings back.pdf (and drop.pdf with it: the undo restores the whole cell).
    const [removal] = (await agent.get(`/api/v1/tables/${table.id}/history?rowId=${rowId}`).expect(200)).body.entries;
    await agent.post(`/api/v1/tables/history/${removal.id}/restore`).expect(200);
    await sweep(10);
    expect(await detached()).toEqual({ "back.pdf": false, "drop.pdf": false, "keep.pdf": false });

    // Removed again; 29 days later still there, past 30 days deleted from storage and Zing Planner.
    await prisma.dataChange.updateMany({ data: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
    await cell([keep, back]);
    await sweep(0);
    expect((await sweep(29)).deleted).toBe(0);
    expect((await sweep(31)).deleted).toBe(1);
    expect(store.removed).toEqual([`${TEST_COMPANY}/tables/${table.id}/${drop.id}`]);
    expect((await prisma.dataFile.findMany()).map((f) => f.name).sort()).toEqual(["back.pdf", "keep.pdf"]);
    await agent.get(`/api/v1/tables/files/${drop.id}`).expect(404);

    // Undoing that removal now brings back what still exists; a cell whose files are all gone says why.
    const [latest] = (await agent.get(`/api/v1/tables/${table.id}/history?rowId=${rowId}`).expect(200)).body.entries;
    const restored = (await agent.post(`/api/v1/tables/history/${latest.id}/restore`).expect(200)).body.rows[0];
    expect(restored.values[column.id].map((f: FileRef) => f.name)).toEqual(["keep.pdf", "back.pdf"]);

    const {
      table: { id: otherTable },
      column: other,
      rowId: otherRow,
    } = await tableWithFiles(agent);
    const gone = await uploadFile(agent, otherTable, { name: "gone.pdf", size: 10, mime: "application/pdf" });
    await agent.patch(`/api/v1/tables/rows/${otherRow}`).send({ values: { [other.id]: [gone] } }).expect(200);
    await prisma.dataChange.updateMany({ data: { updatedAt: new Date(Date.now() - 10 * 60_000) } });
    await agent.patch(`/api/v1/tables/rows/${otherRow}`).send({ values: { [other.id]: null } }).expect(200);
    await sweep(0);
    await sweep(31);
    const [cleared] = (await agent.get(`/api/v1/tables/${otherTable}/history?rowId=${otherRow}`).expect(200)).body.entries;
    expect((await agent.post(`/api/v1/tables/history/${cleared.id}/restore`).expect(409)).body.error.message).toMatch(/kept for 30 days/);
  });

  it("are off without storage on the server, or when the company's switch is off", async () => {
    const { agent } = await signedIn("u@x.io");
    const { table } = await tableWithFiles(agent);
    expect((await agent.get("/api/v1/auth/me").expect(200)).body.user.company.features).toContain("files");

    setStorageForTests(null);
    expect((await agent.get("/api/v1/auth/me").expect(200)).body.user.company.features).not.toContain("files");
    await agent.post(`/api/v1/tables/${table.id}/files`).send({ name: "x.txt", size: 1, mime: "text/plain" }).expect(403);
    expect((await agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "More", type: "files" }).expect(403)).body.error.code).toBe("feature_disabled");

    setStorageForTests(store.storage);
    await prisma.company.update({ where: { id: TEST_COMPANY }, data: { features: { set: ["tables"] } } });
    forgetCompany(TEST_COMPANY);
    await agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "More", type: "files" }).expect(403);
    const text = (await agent.post(`/api/v1/tables/${table.id}/columns`).send({ name: "Plain", type: "text" }).expect(201)).body.column;
    await agent.patch(`/api/v1/tables/columns/${text.id}`).send({ type: "files" }).expect(403);
  });
});
