/**
 * CS-06b-2b acceptance tests — per-tab pods filter route on `workloads`
 * activities (`setRoute`, `OpenRequest.route`) — the history half of
 * "route → history / deep link"
 * (openspec/changes/cs-06b-2b-columns-views/design.md §History).
 */
import { describe, expect, it } from "vitest";
import { MAX_ACTIVITY_ROUTE_LENGTH, initialShellState, shellReducer, type ShellState } from "./shellStore";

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

describe("shellReducer setRoute (CS-06b-2b)", () => {
  it("a new activity has NO route key; setRoute records and '' removes it", () => {
    const s0 = withTabs();
    expect(Object.hasOwn(s0.activities["a-1"], "route")).toBe(false);
    const s1 = shellReducer(s0, { type: "setRoute", id: "a-1", route: "l=app%3Dweb" });
    expect(s1.activities["a-1"].route).toBe("l=app%3Dweb");
    expect(Object.hasOwn(s0.activities["a-1"], "route")).toBe(false); // input not mutated
    const s2 = shellReducer(s1, { type: "setRoute", id: "a-1", route: "" });
    expect(Object.hasOwn(s2.activities["a-1"], "route")).toBe(false);
    expect(s2.activities["a-1"]).toEqual(s0.activities["a-1"]);
  });

  it("never touches focus, history, recency or zones", () => {
    const s0 = withTabs();
    const s1 = shellReducer(s0, { type: "setRoute", id: "a-1", route: "sort=-.metadata.name" });
    expect(s1.zones).toBe(s0.zones);
    expect(s1.history).toBe(s0.history);
    expect(s1.historyIndex).toBe(s0.historyIndex);
    expect(s1.recency).toBe(s0.recency);
    expect(s1.focusedZone).toBe(s0.focusedZone);
  });

  it("unknown id, non-workloads kind, unchanged value or an oversize route → same state", () => {
    const s0 = withTabs();
    expect(shellReducer(s0, { type: "setRoute", id: "a-99", route: "l=x" })).toBe(s0);
    expect(shellReducer(s0, { type: "setRoute", id: "a-2", route: "l=x" })).toBe(s0);
    expect(shellReducer(s0, { type: "setRoute", id: "a-1", route: "" })).toBe(s0);
    const s1 = shellReducer(s0, { type: "setRoute", id: "a-1", route: "l=x" });
    expect(shellReducer(s1, { type: "setRoute", id: "a-1", route: "l=x" })).toBe(s1);
    expect(MAX_ACTIVITY_ROUTE_LENGTH).toBe(8192);
    expect(
      shellReducer(s0, { type: "setRoute", id: "a-1", route: "q=" + "a".repeat(MAX_ACTIVITY_ROUTE_LENGTH) }),
    ).toBe(s0);
  });

  it("the route survives a move to another zone and focus changes", () => {
    let s = shellReducer(withTabs(), { type: "setRoute", id: "a-1", route: "l=app%3Dweb" });
    s = shellReducer(s, { type: "moveTo", id: "a-1", zone: "bottom" });
    s = shellReducer(s, { type: "focus", id: "a-2" });
    s = shellReducer(s, { type: "navigateBack" });
    expect(s.activities["a-1"].route).toBe("l=app%3Dweb");
  });
});

describe("shellReducer open with route (deep link)", () => {
  it("a new workloads tab opened with a route carries it; '' or absent → no key", () => {
    const s = shellReducer(initialShellState(), {
      type: "open",
      request: { kind: "workloads", clusterId: "c", namespace: "web", target: "v1/pods", route: "l=app%3Dweb" },
    });
    expect(s.activities["a-1"].route).toBe("l=app%3Dweb");
    const bare = shellReducer(initialShellState(), {
      type: "open",
      request: { kind: "workloads", clusterId: "c", namespace: "web", target: "v1/pods", route: "" },
    });
    expect(Object.hasOwn(bare.activities["a-1"], "route")).toBe(false);
  });

  it("opening an existing tab (dedupe) replaces its route only when one is given", () => {
    let s = shellReducer(withTabs(), { type: "setRoute", id: "a-1", route: "l=old" });
    s = shellReducer(s, {
      type: "open",
      request: { kind: "workloads", clusterId: "c", namespace: "n", target: "v1/pods" },
    });
    expect(Object.keys(s.activities)).toEqual(["a-1", "a-2"]);
    expect(s.activities["a-1"].route).toBe("l=old");
    s = shellReducer(s, {
      type: "open",
      request: { kind: "workloads", clusterId: "c", namespace: "n", target: "v1/pods", route: "l=new" },
    });
    expect(Object.keys(s.activities)).toEqual(["a-1", "a-2"]);
    expect(s.activities["a-1"].route).toBe("l=new");
    expect(s.zones.main.active).toBe("a-1");
  });

  it("a route on a non-workloads open is ignored", () => {
    const s = shellReducer(initialShellState(), {
      type: "open",
      request: { kind: "logs", clusterId: "c", namespace: "n", target: "pod/p", route: "l=x" },
    });
    expect(Object.hasOwn(s.activities["a-1"], "route")).toBe(false);
  });
});
