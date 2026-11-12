/**
 * CS-15 acceptance tests — shellStore `setSession` action (additive to the
 * CS-18a reducer; openspec/changes/cs-15-logs-viewer/design.md §"shellStore").
 */
import { describe, expect, it } from "vitest";
import { initialShellState, shellReducer, type ShellState } from "./shellStore";
import { closeRequiresConfirm } from "./activity";

function withTabs(): ShellState {
  let s = initialShellState();
  s = shellReducer(s, {
    type: "open",
    request: { kind: "workloads", clusterId: "c", namespace: "n", target: "v1/pods" },
  });
  s = shellReducer(s, {
    type: "open",
    request: { kind: "logs", clusterId: "c", namespace: "n", target: "pod/p", zone: "bottom" },
  });
  return s;
}

describe("shellReducer setSession (CS-15)", () => {
  it("records and clears the session of a logs activity", () => {
    const s0 = withTabs();
    const s1 = shellReducer(s0, { type: "setSession", id: "a-2", sessionId: "l-1" });
    expect(s1.activities["a-2"].sessionId).toBe("l-1");
    expect(closeRequiresConfirm(s1.activities["a-2"])).toBe(true);
    expect(s0.activities["a-2"].sessionId).toBeNull(); // input not mutated
    const s2 = shellReducer(s1, { type: "setSession", id: "a-2", sessionId: null });
    expect(s2.activities["a-2"].sessionId).toBeNull();
    expect(closeRequiresConfirm(s2.activities["a-2"])).toBe(false);
  });

  it("never touches focus, history or recency", () => {
    const s0 = withTabs();
    const s1 = shellReducer(s0, { type: "setSession", id: "a-2", sessionId: "l-1" });
    expect(s1.zones).toBe(s0.zones);
    expect(s1.history).toBe(s0.history);
    expect(s1.historyIndex).toBe(s0.historyIndex);
    expect(s1.recency).toBe(s0.recency);
    expect(s1.focusedZone).toBe(s0.focusedZone);
  });

  it("is a no-op (same state object) for unknown ids, non-session kinds and unchanged values", () => {
    const s0 = withTabs();
    expect(shellReducer(s0, { type: "setSession", id: "a-99", sessionId: "l-1" })).toBe(s0);
    expect(shellReducer(s0, { type: "setSession", id: "a-1", sessionId: "l-1" })).toBe(s0);
    expect(shellReducer(s0, { type: "setSession", id: "a-2", sessionId: null })).toBe(s0);
    const s1 = shellReducer(s0, { type: "setSession", id: "a-2", sessionId: "l-1" });
    expect(shellReducer(s1, { type: "setSession", id: "a-2", sessionId: "l-1" })).toBe(s1);
  });

  it("a live logs tab survives Close all and LRU eviction (CS-18a rules apply once set)", () => {
    const s1 = shellReducer(withTabs(), { type: "setSession", id: "a-2", sessionId: "l-1" });
    const s2 = shellReducer(s1, { type: "closeAll", zone: "bottom" });
    expect(s2.zones.bottom.tabs).toEqual(["a-2"]);
    const s3 = shellReducer(shellReducer(s2, { type: "setSession", id: "a-2", sessionId: null }), {
      type: "closeAll",
      zone: "bottom",
    });
    expect(s3.zones.bottom.tabs).toEqual([]);
  });
});
