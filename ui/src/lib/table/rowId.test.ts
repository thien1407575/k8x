/** CS-35 S1 acceptance: stable row ids (P13). RED until 35-1. */
import { describe, expect, it } from "vitest";
import { rowDomId, stableRowKey } from "./rowId";

describe("stableRowKey", () => {
  it("prefers the uid", () => {
    expect(stableRowKey({ uid: "abc-1", namespace: "ns", name: "x" })).toBe("abc-1");
  });
  it("falls back to namespace/name when uid is missing or empty", () => {
    expect(stableRowKey({ uid: null, namespace: "ns", name: "x" })).toBe("ns/x");
    expect(stableRowKey({ uid: "", namespace: "ns", name: "x" })).toBe("ns/x");
    expect(stableRowKey({ name: "node-1" })).toBe("/node-1");
  });
});

describe("rowDomId", () => {
  it("is deterministic, prefixed and DOM-safe", () => {
    const id = rowDomId("res-row", "ns/web 1");
    expect(id).toBe(rowDomId("res-row", "ns/web 1"));
    expect(id.startsWith("res-row-")).toBe(true);
    expect(/^[A-Za-z0-9_-]+$/.test(id)).toBe(true);
  });
  it("encodes exactly as specified", () => {
    expect(rowDomId("r", "a/b")).toBe("r-a_2fb");
    expect(rowDomId("r", "a-b")).toBe("r-a_2db");
    expect(rowDomId("r", "a_b")).toBe("r-a_5fb");
  });
  it("is injective for lookalike keys", () => {
    const ids = new Set(["a/b", "a_b", "a-b", "a b", "a.b"].map((k) => rowDomId("r", k)));
    expect(ids.size).toBe(5);
  });
});
