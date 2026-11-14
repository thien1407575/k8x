/**
 * CS-06b-2c-1 acceptance tests — per-tab pods column state on `workloads`
 * activities (`setColumns`; UXR-11; openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §shellStore).
 */
import { describe, expect, it } from "vitest";
import type { PodColumnState } from "../table/podColumns";
import { initialShellState, shellReducer, type ShellState } from "./shellStore";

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

describe("shellReducer setColumns (CS-06b-2c-1)", () => {
  it("stores the normalized state; {} removes the key", () => {
    const s0 = withTabs();
    expect(Object.hasOwn(s0.activities["a-1"], "columns")).toBe(false);
    const messy = { hidden: ["node", "name", "node"], widths: { age: 63.6 } } as unknown as PodColumnState;
    const s1 = shellReducer(s0, { type: "setColumns", id: "a-1", columns: messy });
    expect(s1.activities["a-1"].columns).toEqual({ hidden: ["node"], widths: { age: 64 } });
    expect(Object.hasOwn(s0.activities["a-1"], "columns")).toBe(false); // input not mutated
    const s2 = shellReducer(s1, { type: "setColumns", id: "a-1", columns: {} });
    expect(Object.hasOwn(s2.activities["a-1"], "columns")).toBe(false);
    expect(s2.activities["a-1"]).toEqual(s0.activities["a-1"]);
  });

  it("unknown id, another kind, invalid input or an unchanged value → same state", () => {
    const s0 = withTabs();
    const cols: PodColumnState = { hidden: ["ip"] };
    expect(shellReducer(s0, { type: "setColumns", id: "a-99", columns: cols })).toBe(s0);
    expect(shellReducer(s0, { type: "setColumns", id: "a-2", columns: cols })).toBe(s0);
    expect(shellReducer(s0, { type: "setColumns", id: "a-1", columns: {} })).toBe(s0);
    const invalid = { hidden: "ip" } as unknown as PodColumnState;
    expect(shellReducer(s0, { type: "setColumns", id: "a-1", columns: invalid })).toBe(s0);
    const s1 = shellReducer(s0, { type: "setColumns", id: "a-1", columns: cols });
    expect(s1).not.toBe(s0);
    expect(shellReducer(s1, { type: "setColumns", id: "a-1", columns: { hidden: ["ip"] } })).toBe(s1);
  });

  it("never touches focus, history, recency, zones or the tab's route", () => {
    let s0 = withTabs();
    s0 = shellReducer(s0, { type: "setRoute", id: "a-1", route: "l=app%3Dweb" });
    const s1 = shellReducer(s0, { type: "setColumns", id: "a-1", columns: { widths: { name: 240 } } });
    expect(s1.zones).toBe(s0.zones);
    expect(s1.history).toBe(s0.history);
    expect(s1.historyIndex).toBe(s0.historyIndex);
    expect(s1.recency).toBe(s0.recency);
    expect(s1.focusedZone).toBe(s0.focusedZone);
    expect(s1.activities["a-1"].route).toBe("l=app%3Dweb");
    expect(s1.activities["a-1"].columns).toEqual({ widths: { name: 240 } });
  });

  it("a deduped open keeps the tab's columns; a new tab has none", () => {
    let s = withTabs();
    s = shellReducer(s, { type: "setColumns", id: "a-1", columns: { hidden: ["ip"] } });
    s = shellReducer(s, {
      type: "open",
      request: { kind: "workloads", clusterId: "c", namespace: "n", target: "v1/pods", route: "l=x%3Dy" },
    });
    expect(s.activities["a-1"].columns).toEqual({ hidden: ["ip"] });
    s = shellReducer(s, {
      type: "open",
      request: { kind: "workloads", clusterId: "c", namespace: "other", target: "v1/pods" },
    });
    expect(Object.hasOwn(s.activities["a-3"], "columns")).toBe(false);
  });
});
