/**
 * CS-H3 slice H3-2 acceptance (finding H3-14) — `mergeRestoredLayout` must not
 * leave an unpinned twin next to the restored pinned tab. A KEPT activity is
 * dropped only when ALL hold: unpinned, no `sessionId`, and equal to a restored
 * activity on (zone, kind, clusterId, namespace, target). The restored pinned
 * tab wins. Everything else is kept verbatim (layout.merge.test.ts stays green).
 * Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import type { WireLayout, WireTab } from "../bindings";
import { mergeRestoredLayout, restoreContextLayout } from "./layout";
import { initialShellState, openOutcome, shellReducer, tabsOf, type OpenRequest, type ShellState } from "./shellStore";

const C = "prod-eu-west";
const OTHER = "staging";

const wireTab = (over: Partial<WireTab> = {}): WireTab => ({
  kind: "resources",
  namespace: "*",
  target: "apps/v1/statefulsets",
  zone: "main",
  group: 0,
  ...over,
});
const wire = (tabs: WireTab[]): WireLayout => ({ bottomVisible: true, rightVisible: true, split: null, tabs });

/** A shell holding exactly `requests`, in order; returns the ids by index. */
function shellWith(requests: OpenRequest[], sessions: Record<number, string> = {}): { state: ShellState; ids: string[] } {
  let state = initialShellState();
  const ids: string[] = [];
  requests.forEach((request, i) => {
    const outcome = openOutcome(state, request);
    if (outcome.id === null) throw new Error(`open rejected: #${i}`);
    state = outcome.state;
    ids.push(outcome.id);
  });
  for (const [i, sessionId] of Object.entries(sessions)) {
    state = shellReducer(state, { type: "setSession", id: ids[Number(i)], sessionId });
  }
  return { state, ids };
}

const twin = (over: Partial<OpenRequest> = {}): OpenRequest => ({
  kind: "resources",
  clusterId: C,
  namespace: "*",
  target: "apps/v1/statefulsets",
  zone: "main",
  ...over,
});

/** All activities (any zone) matching a kind + target. */
const matching = (state: ShellState, kind: string, target: string) =>
  Object.values(state.activities).filter((a) => a.kind === kind && a.target === target);

describe("H3-14: mergeRestoredLayout dedupes an unpinned, session-less twin", () => {
  it("drops the unpinned twin; the restored pinned tab is the only one left", () => {
    const { state } = shellWith([twin()]);
    const merged = mergeRestoredLayout(state, restoreContextLayout(wire([wireTab()]), C), C);
    const left = matching(merged, "resources", "apps/v1/statefulsets");
    expect(left).toHaveLength(1);
    expect(left[0].pinned).toBe(true);
    expect(left[0].sessionId).toBeNull();
    expect(tabsOf(merged, "main").map((a) => a.id)).toEqual([left[0].id]);
  });

  it("keeps the unpinned tab when ANY identity field differs (namespace, target, zone, cluster, kind)", () => {
    const variants: Array<[string, OpenRequest, WireTab]> = [
      ["namespace", twin({ namespace: "default" }), wireTab()],
      ["target", twin({ target: "apps/v1/daemonsets" }), wireTab()],
      ["zone", twin({ zone: "bottom" }), wireTab()],
      ["cluster", twin({ clusterId: OTHER }), wireTab()],
      ["kind", twin({ kind: "workloads", target: "v1/pods" }), wireTab({ target: "v1/pods" })],
    ];
    for (const [field, request, restoredTab] of variants) {
      const { state, ids } = shellWith([request]);
      const merged = mergeRestoredLayout(state, restoreContextLayout(wire([restoredTab]), C), C);
      expect(merged.activities[ids[0]], field).toEqual(state.activities[ids[0]]);
    }
  });

  it("keeps a live session tab even when it equals a restored tab on the identity fields", () => {
    const logs: OpenRequest = { kind: "logs", clusterId: C, namespace: "default", target: "v1/pods/web-1", zone: "bottom" };
    const { state, ids } = shellWith([logs], { 0: "l-1" });
    const restored = restoreContextLayout(
      wire([wireTab({ kind: "logs", namespace: "default", target: "v1/pods/web-1", zone: "bottom" })]),
      C,
    );
    const merged = mergeRestoredLayout(state, restored, C);
    expect(merged.activities[ids[0]]).toEqual(state.activities[ids[0]]);
    expect(merged.activities[ids[0]].sessionId).toBe("l-1");
    expect(matching(merged, "logs", "v1/pods/web-1")).toHaveLength(2); // kept live + restored pinned
  });

  it("leaves no dangling reference when the dropped twin was focused, and focus moves to the restored tab", () => {
    const { state, ids } = shellWith([twin()]);
    const focused = shellReducer(state, { type: "focus", id: ids[0] });
    const merged = mergeRestoredLayout(focused, restoreContextLayout(wire([wireTab()]), C), C);
    expect(merged.activities[ids[0]]).toBeUndefined();
    const known = new Set(Object.keys(merged.activities));
    for (const id of [...merged.history, ...merged.recency]) expect(known.has(id), id).toBe(true);
    for (const z of ["main", "bottom", "right"] as const) {
      for (const id of merged.zones[z].tabs) expect(known.has(id), id).toBe(true);
      const active = merged.zones[z].active;
      if (active !== null) expect(known.has(active), `${z} active`).toBe(true);
    }
    const restoredId = tabsOf(merged, "main")[0].id;
    expect(merged.zones.main.active).toBe(restoredId);
    expect(merged.historyIndex).toBeLessThan(merged.history.length);
  });

  it("is pure: neither input is mutated", () => {
    const { state } = shellWith([twin()]);
    const restored = restoreContextLayout(wire([wireTab()]), C);
    const before = JSON.stringify([state, restored]);
    mergeRestoredLayout(state, restored, C);
    expect(JSON.stringify([state, restored])).toBe(before);
  });
});
