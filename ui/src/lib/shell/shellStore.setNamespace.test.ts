/**
 * CS-43 acceptance — `setNamespace` retargets a list tab's namespace pin IN
 * PLACE (openspec/changes/cs-43-namespace-scope/design.md §1). Planner-owned,
 * READ-ONLY. Red today: the reducer has no `setNamespace` action, so every
 * dispatch returns the same state. The action is cast because the union does
 * not have it yet (slice 43-1 adds it).
 */
import { describe, expect, it } from "vitest";
import { initialShellState, shellReducer, type ShellAction, type ShellState } from "./shellStore";

const C = "c";
const setNs = (id: string, namespace: string, route?: string): ShellAction =>
  ({ type: "setNamespace", id, namespace, ...(route !== undefined ? { route } : {}) }) as unknown as ShellAction;

function pods(s: ShellState, namespace: string): ShellState {
  return shellReducer(s, { type: "open", request: { kind: "workloads", clusterId: C, namespace, target: "v1/pods" } });
}

describe("shellReducer setNamespace (CS-43)", () => {
  it("changes the pin of the SAME tab: no new tab, same id, same zone order", () => {
    const s0 = pods(initialShellState(), "default");
    const s1 = shellReducer(s0, setNs("a-1", "checkout"));
    expect(s1.activities["a-1"].namespace).toBe("checkout");
    expect(s1.zones.main.tabs).toEqual(s0.zones.main.tabs);
    expect(Object.keys(s1.activities)).toEqual(["a-1"]);
    expect(s0.activities["a-1"].namespace).toBe("default"); // input not mutated
  });

  it("`*` is a valid target; an invalid name leaves the state untouched", () => {
    const s0 = pods(initialShellState(), "default");
    expect(shellReducer(s0, setNs("a-1", "*")).activities["a-1"].namespace).toBe("*");
    expect(shellReducer(s0, setNs("a-1", "Bad_NS"))).toBe(s0);
    expect(shellReducer(s0, setNs("a-1", ""))).toBe(s0);
  });

  it("works on a resources tab too", () => {
    let s = shellReducer(initialShellState(), {
      type: "open",
      request: { kind: "resources", clusterId: C, namespace: "default", target: "apps/v1/deployments" },
    });
    s = shellReducer(s, setNs("a-1", "payments"));
    expect(s.activities["a-1"].namespace).toBe("payments");
    expect(s.activities["a-1"].target).toBe("apps/v1/deployments");
  });

  it("replaces the route when one is given (`\"\"` removes it); keeps it when omitted", () => {
    let s = pods(initialShellState(), "default");
    s = shellReducer(s, { type: "setRoute", id: "a-1", route: "ns=web&l=app%3Dweb" });
    const kept = shellReducer(s, setNs("a-1", "checkout"));
    expect(kept.activities["a-1"].route).toBe("ns=web&l=app%3Dweb");
    const swapped = shellReducer(s, setNs("a-1", "checkout", "l=app%3Dweb"));
    expect(swapped.activities["a-1"].route).toBe("l=app%3Dweb");
    const cleared = shellReducer(s, setNs("a-1", "checkout", ""));
    expect(Object.hasOwn(cleared.activities["a-1"], "route")).toBe(false);
  });

  it("unknown id, unchanged namespace, session or inspector kinds → same state", () => {
    let s = pods(initialShellState(), "default");
    s = shellReducer(s, { type: "open", request: { kind: "logs", clusterId: C, namespace: "default", target: "pod/p", zone: "bottom" } });
    s = shellReducer(s, { type: "open", request: { kind: "inspector", clusterId: C, namespace: "default", target: "pod/p", zone: "right" } });
    expect(shellReducer(s, setNs("zzz", "x"))).toBe(s);
    expect(shellReducer(s, setNs("a-1", "default"))).toBe(s);
    expect(shellReducer(s, setNs("a-2", "x"))).toBe(s);
    expect(shellReducer(s, setNs("a-3", "x"))).toBe(s);
  });

  it("never touches focus, recency or the pinned flag", () => {
    const s0 = pods(initialShellState(), "default");
    const s1 = shellReducer(s0, setNs("a-1", "checkout"));
    expect(s1.focusedZone).toBe(s0.focusedZone);
    expect(s1.recency).toBe(s0.recency);
    expect(s1.activities["a-1"].pinned).toBe(s0.activities["a-1"].pinned);
  });

  it("dedupe collision, current tab unpinned: focus the existing tab and close the current one", () => {
    let s = pods(initialShellState(), "checkout"); // a-1
    s = shellReducer(s, { type: "open", request: { kind: "workloads", clusterId: C, namespace: "default", target: "v1/pods" }, newTab: true }); // a-2
    s = shellReducer(s, setNs("a-2", "checkout"));
    expect(Object.keys(s.activities)).toEqual(["a-1"]);
    expect(s.zones.main.active).toBe("a-1");
  });

  it("dedupe collision, current tab pinned: keep it unchanged and only focus the existing tab", () => {
    let s = pods(initialShellState(), "checkout"); // a-1
    s = shellReducer(s, { type: "open", request: { kind: "workloads", clusterId: C, namespace: "default", target: "v1/pods" }, newTab: true }); // a-2
    s = shellReducer(s, { type: "togglePin", id: "a-2" });
    s = shellReducer(s, setNs("a-2", "checkout"));
    expect(Object.keys(s.activities).sort()).toEqual(["a-1", "a-2"]);
    expect(s.activities["a-2"].namespace).toBe("default");
    expect(s.zones.main.active).toBe("a-1");
  });
});
