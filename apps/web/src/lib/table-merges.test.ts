import { describe, expect, it } from "vitest";
import { blockIndex, mergesOverlap, pruneMerges, resolveMerges, type MergeDTO } from "@orbit/shared";

const m = (id: string, rowIds: string[], columnIds: string[]): MergeDTO => ({ id, rowIds, columnIds });
const cols = (...ids: string[]) => ids.map((id) => ({ id, type: "text" as const }));

describe("merged cells", () => {
  it("are drawn only where their rows and columns sit side by side", () => {
    const merges = [m("a", ["r2", "r3"], ["c1", "c2"]), m("b", ["r1", "r3"], ["c3"])];
    expect(resolveMerges(merges, ["r1", "r2", "r3"], ["c1", "c2", "c3"])).toEqual([{ merge: merges[0], r0: 1, r1: 2, c0: 0, c1: 1 }]);
    // Sorted differently: "a" isn't side by side any more, while "b" now is.
    expect(resolveMerges(merges, ["r2", "r1", "r3"], ["c1", "c2", "c3"]).map((b) => b.merge.id)).toEqual(["b"]);
    // A hidden column: gone from view, not drawn.
    expect(resolveMerges(merges, ["r1", "r2", "r3"], ["c1", "c3"])).toEqual([]);
  });

  it("index every covered cell", () => {
    const [block] = resolveMerges([m("a", ["r1", "r2"], ["c1", "c2"])], ["r1", "r2"], ["c1", "c2"]);
    expect([...blockIndex([block]).keys()].sort()).toEqual(["0:0", "0:1", "1:0", "1:1"]);
  });

  it("overlap when they share a row and a column", () => {
    expect(mergesOverlap(m("a", ["r1", "r2"], ["c1"]), m("b", ["r2"], ["c1", "c2"]))).toBe(true);
    expect(mergesOverlap(m("a", ["r1", "r2"], ["c1"]), m("b", ["r2"], ["c2"]))).toBe(false);
  });

  it("shrink when rows or columns go, and go when broken up, unmergeable or down to one cell", () => {
    const merges = [m("a", ["r1", "r2", "r3"], ["c1"]), m("b", ["r1", "r2"], ["c2", "c3"]), m("c", ["r1"], ["c3", "c4"])];
    // r1 deleted: "a" shrinks, "b" shrinks, "c" is down to nothing.
    expect(pruneMerges(merges, ["r2", "r3"], cols("c1", "c2", "c3", "c4"))).toEqual([m("a", ["r2", "r3"], ["c1"]), m("b", ["r2"], ["c2", "c3"])]);
    // c4 turned into a Files column: "c" goes.
    expect(pruneMerges(merges, ["r1", "r2", "r3"], [...cols("c1", "c2", "c3"), { id: "c4", type: "files" }]).map((x) => x.id)).toEqual(["a", "b"]);
    // A row moved in between r1 and r2: "a" and "b" are broken up.
    expect(pruneMerges(merges, ["r1", "rx", "r2", "r3"], cols("c1", "c2", "c3", "c4")).map((x) => x.id)).toEqual(["c"]);
    // Rows swapped inside a block: still side by side, lists follow the new order.
    expect(pruneMerges([m("a", ["r1", "r2"], ["c1"])], ["r2", "r1"], cols("c1"))).toEqual([m("a", ["r2", "r1"], ["c1"])]);
  });
});
