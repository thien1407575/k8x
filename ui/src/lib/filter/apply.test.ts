/**
 * CS-06 acceptance tests — local filter over visible columns
 * (openspec/changes/cs-06-live-table/design.md §Filter grammar).
 */
import { describe, expect, it } from "vitest";
import { MOCK_PODS } from "../mock-data";
import { applyLocalFilter } from "./apply";
import type { FilterTerm } from "./parse";

const text = (value: string, negate = false): FilterTerm => ({ kind: "text", value, negate });
const regex = (source: string, negate = false): FilterTerm => ({ kind: "regex", source, negate });
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("applyLocalFilter", () => {
  it("no terms → all rows, same order", () => {
    expect(names(applyLocalFilter(MOCK_PODS, []))).toEqual(names(MOCK_PODS));
  });

  it("text is a case-insensitive substring over any visible column", () => {
    expect(names(applyLocalFilter(MOCK_PODS, [text("CRASHLOOP")]))).toEqual([
      "checkout-api-7d9f8b6c4-x2k9p",
    ]);
    // node column
    const byNode = applyLocalFilter(MOCK_PODS, [text("node-eu-1b-3")]);
    expect(byNode.length).toBeGreaterThan(0);
    expect(byNode.every((p) => p.node === "node-eu-1b-3" || p.name.includes("node-eu-1b-3"))).toBe(true);
  });

  it("negation excludes matches", () => {
    const rows = applyLocalFilter(MOCK_PODS, [text("Running", true)]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((p) => p.status === "Running")).toBe(false);
  });

  it("regex terms match visible columns", () => {
    const rows = applyLocalFilter(MOCK_PODS, [regex("^checkout-worker")]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((p) => p.name.startsWith("checkout-worker"))).toBe(true);
    const notApi = applyLocalFilter(MOCK_PODS, [regex("^checkout-api", true)]);
    expect(notApi.some((p) => p.name.startsWith("checkout-api"))).toBe(false);
  });

  it("terms are AND-ed", () => {
    const rows = applyLocalFilter(MOCK_PODS, [text("checkout-api"), text("Running")]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((p) => p.name.includes("checkout-api") && p.status === "Running")).toBe(true);
  });

  it("an unsafe regex never throws and matches nothing", () => {
    expect(() => applyLocalFilter(MOCK_PODS, [regex("(a+)+$")])).not.toThrow();
    expect(applyLocalFilter(MOCK_PODS, [regex("(a+)+$")])).toEqual([]);
  });
});
