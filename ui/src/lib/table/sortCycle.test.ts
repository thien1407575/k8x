/** CS-35 S2 acceptance: header sort cycle and stable sort. RED until 35-2. */
import { describe, expect, it } from "vitest";
import type { TableRow } from "../api";
import { ariaSortOf, nextSort, sortTableRows, type HeaderSort } from "./sortCycle";

const row = (name: string, ns: string | null, cells: (string | null)[], createdAt: string | null = null): TableRow => ({
  uid: `u-${ns}-${name}`,
  name,
  namespace: ns,
  resourceVersion: "1",
  createdAt,
  cells,
});

describe("nextSort", () => {
  it("threeState cycles asc, desc, none", () => {
    const a = nextSort(null, 2, "text", "threeState");
    expect(a).toEqual({ col: 2, dir: "asc", type: "text" });
    const d = nextSort(a, 2, "text", "threeState");
    expect(d).toEqual({ col: 2, dir: "desc", type: "text" });
    expect(nextSort(d, 2, "text", "threeState")).toBeNull();
  });
  it("twoState toggles and never returns null", () => {
    const a = nextSort(null, 0, "text", "twoState");
    const d = nextSort(a, 0, "text", "twoState");
    expect(d?.dir).toBe("desc");
    expect(nextSort(d, 0, "text", "twoState")?.dir).toBe("asc");
  });
  it("another column starts at asc", () => {
    const cur: HeaderSort = { col: 1, dir: "desc", type: "number" };
    expect(nextSort(cur, 3, "age", "threeState")).toEqual({ col: 3, dir: "asc", type: "age" });
  });
});

describe("ariaSortOf", () => {
  it("maps state to aria-sort", () => {
    const s: HeaderSort = { col: 1, dir: "asc", type: "text" };
    expect(ariaSortOf(s, 1)).toBe("ascending");
    expect(ariaSortOf({ ...s, dir: "desc" }, 1)).toBe("descending");
    expect(ariaSortOf(s, 2)).toBe("none");
    expect(ariaSortOf(null, 0)).toBe("none");
  });
});

describe("sortTableRows", () => {
  const rows = [
    row("b", "ns1", ["b", "10", "Running"]),
    row("a", "ns2", ["a", "9", "Failed"]),
    row("c", "ns1", ["c", "x", "Pending"]),
    row("d", "ns1", ["d", "10", "Running"]),
  ];
  it("null keeps the default order and returns a copy", () => {
    const out = sortTableRows(rows, null);
    expect(out.map((r) => r.name)).toEqual(["b", "a", "c", "d"]);
    expect(out).not.toBe(rows);
  });
  it("text asc and desc", () => {
    expect(sortTableRows(rows, { col: 0, dir: "asc", type: "text" }).map((r) => r.name)).toEqual(["a", "b", "c", "d"]);
    expect(sortTableRows(rows, { col: 0, dir: "desc", type: "text" }).map((r) => r.name)).toEqual(["d", "c", "b", "a"]);
  });
  it("number is natural, non-numeric last, ties by namespace then name", () => {
    const asc = sortTableRows(rows, { col: 1, dir: "asc", type: "number" }).map((r) => r.name);
    expect(asc).toEqual(["a", "b", "d", "c"]);
  });
  it("status sorts by severity, worst first on asc", () => {
    const asc = sortTableRows(rows, { col: 2, dir: "asc", type: "status" }).map((r) => r.name);
    expect(asc).toEqual(["a", "c", "b", "d"]);
  });
  it("age sorts by createdAt", () => {
    const aged = [
      row("new", null, ["new"], "2026-11-23T11:00:00Z"),
      row("old", null, ["old"], "2026-11-01T00:00:00Z"),
    ];
    expect(sortTableRows(aged, { col: 0, dir: "desc", type: "age" }).map((r) => r.name)).toEqual(["old", "new"]);
  });
  it("does not mutate the input", () => {
    const before = rows.map((r) => r.name);
    sortTableRows(rows, { col: 0, dir: "desc", type: "text" });
    expect(rows.map((r) => r.name)).toEqual(before);
  });
});
