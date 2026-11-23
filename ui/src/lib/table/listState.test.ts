/** CS-35 S1 acceptance: list state derivation (P4, P5, P15). RED until 35-1. */
import { describe, expect, it } from "vitest";
import { deriveListState, listStateMessage, type ListStateInput } from "./listState";

const base: ListStateInput = { loading: false, error: null, rowCount: 3, visibleCount: 3, filter: "", kindLabel: "Pods" };

describe("deriveListState", () => {
  it("loading with no rows", () => {
    expect(deriveListState({ ...base, loading: true, rowCount: 0, visibleCount: 0 }).kind).toBe("loading");
  });
  it("refresh with rows already shown stays ready", () => {
    expect(deriveListState({ ...base, loading: true }).kind).toBe("ready");
  });
  it("forbidden is distinct from a generic error", () => {
    expect(deriveListState({ ...base, error: "pods is forbidden: User cannot list", rowCount: 0, visibleCount: 0 }).kind).toBe("forbidden");
    expect(deriveListState({ ...base, error: "connection refused", rowCount: 0, visibleCount: 0 }).kind).toBe("error");
  });
  it("empty vs filteredEmpty", () => {
    expect(deriveListState({ ...base, rowCount: 0, visibleCount: 0 }).kind).toBe("empty");
    expect(deriveListState({ ...base, visibleCount: 0, filter: "zzz" })).toEqual({ kind: "filteredEmpty", filter: "zzz" });
  });
  it("ready", () => {
    expect(deriveListState(base)).toEqual({ kind: "ready" });
  });
});

describe("listStateMessage", () => {
  it("is short and never leaks object noise", () => {
    const m = listStateMessage({ kind: "error", message: "x".repeat(500) });
    expect(m.length).toBeLessThanOrEqual(200);
    expect(m).not.toContain("[object");
  });
  it("names the filter for filteredEmpty", () => {
    expect(listStateMessage({ kind: "filteredEmpty", filter: "zzz" })).toContain("zzz");
  });
});
