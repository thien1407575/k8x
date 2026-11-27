/**
 * CS-06b-2c-1 acceptance tests — per-tab pods column state (UXR-11;
 * openspec/changes/cs-06b-2c-columns-autocomplete/design.md §podColumns).
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_COLUMN_STATE,
  HIDEABLE_POD_COLUMNS,
  MAX_COLUMN_WIDTH,
  MAX_HIDDEN_ENTRIES,
  MIN_COLUMN_WIDTH,
  POD_COLUMN_IDS,
  normalizeColumnState,
  resetColumnWidth,
  setColumnWidth,
  toggleColumnHidden,
  type PodColumnId,
  type PodColumnState,
} from "./podColumns";

describe("podColumns — constants", () => {
  it("ids in table order; name is the only non-hideable column; width bounds", () => {
    expect(POD_COLUMN_IDS).toEqual([
      "status",
      "name",
      "namespace",
      "ready",
      "restarts",
      "warning",
      "cpu",
      "mem",
      "ports",
      "node",
      "ip",
      "age",
      "logs",
    ]); // CS-40 integrity-ack I-1: ports + logs added
    expect(HIDEABLE_POD_COLUMNS).toEqual(POD_COLUMN_IDS.filter((id) => id !== "name"));
    expect([MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH]).toEqual([48, 640]);
  });
});

describe("toggleColumnHidden", () => {
  it("hides then shows a column; hidden stays in table order; empty → key removed", () => {
    const s1 = toggleColumnHidden(EMPTY_COLUMN_STATE, "node");
    expect(s1).toEqual({ hidden: ["node"] });
    const s2 = toggleColumnHidden(s1, "status");
    expect(s2).toEqual({ hidden: ["status", "node"] });
    const s3 = toggleColumnHidden(toggleColumnHidden(s2, "node"), "status");
    expect(s3).toEqual({});
    expect(Object.hasOwn(s3, "hidden")).toBe(false);
    expect(EMPTY_COLUMN_STATE).toEqual({}); // never mutated
  });

  it("name and unknown ids are never hidden (same reference); widths are kept", () => {
    const s0: PodColumnState = { widths: { name: 200 } };
    expect(toggleColumnHidden(s0, "name")).toBe(s0);
    expect(toggleColumnHidden(s0, "bogus" as PodColumnId)).toBe(s0);
    expect(toggleColumnHidden(s0, "ip")).toEqual({ hidden: ["ip"], widths: { name: 200 } });
  });
});

describe("setColumnWidth / resetColumnWidth", () => {
  it("rounds and clamps; non-finite or unchanged → same reference", () => {
    const s1 = setColumnWidth(EMPTY_COLUMN_STATE, "restarts", 136.4);
    expect(s1).toEqual({ widths: { restarts: 136 } });
    expect(setColumnWidth(s1, "age", 5)).toEqual({ widths: { restarts: 136, age: MIN_COLUMN_WIDTH } });
    expect(setColumnWidth(s1, "age", 99_999)).toEqual({ widths: { restarts: 136, age: MAX_COLUMN_WIDTH } });
    expect(setColumnWidth(s1, "restarts", 136)).toBe(s1);
    expect(setColumnWidth(s1, "restarts", Number.NaN)).toBe(s1);
    expect(setColumnWidth(s1, "restarts", Number.POSITIVE_INFINITY)).toBe(s1);
  });

  it("reset drops the stored width; the last one removes the key; none stored → same reference", () => {
    const s0: PodColumnState = { hidden: ["ip"], widths: { restarts: 136, age: 64 } };
    const s1 = resetColumnWidth(s0, "restarts");
    expect(s1).toEqual({ hidden: ["ip"], widths: { age: 64 } });
    const s2 = resetColumnWidth(s1, "age");
    expect(s2).toEqual({ hidden: ["ip"] });
    expect(Object.hasOwn(s2, "widths")).toBe(false);
    expect(resetColumnWidth(s2, "age")).toBe(s2);
  });
});

describe("normalizeColumnState (untrusted input)", () => {
  it("canonicalises: drops unknown / duplicate / non-hideable ids, rounds + clamps widths, ignores other keys", () => {
    expect(
      normalizeColumnState({
        hidden: ["node", "name", "bogus", "status", "node", 7],
        widths: { age: 63.6, ip: 10_000, bogus: 100, node: "wide", status: Number.NaN },
        extra: true,
      }),
    ).toEqual({ hidden: ["status", "node"], widths: { age: 64, ip: MAX_COLUMN_WIDTH } });
    expect(normalizeColumnState({})).toEqual({});
    expect(normalizeColumnState({ hidden: [], widths: {} })).toEqual({});
  });

  it("rejects non-objects, wrong field types, oversize lists; prototype keys never become columns", () => {
    for (const bad of [null, undefined, "x", 3, [], { hidden: "node" }, { widths: [] }, { widths: 5 }]) {
      expect(normalizeColumnState(bad), JSON.stringify(bad) ?? "undefined").toBeNull();
    }
    expect(normalizeColumnState({ hidden: Array.from({ length: MAX_HIDDEN_ENTRIES + 1 }, () => "ip") })).toBeNull();
    const proto = normalizeColumnState(JSON.parse('{"widths":{"__proto__":{"age":100},"constructor":90,"ip":80}}'));
    expect(proto).toEqual({ widths: { ip: 80 } });
    expect(Object.getPrototypeOf(proto?.widths)).toBe(Object.prototype);
  });
});
