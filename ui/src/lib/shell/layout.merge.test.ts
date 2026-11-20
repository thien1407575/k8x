/**
 * CS-31 G2 fix round (MED-1, DECISIONS #46) — `mergeRestoredLayout`:
 * applying a LayoutView replaces ONLY the persisted projection
 * (`pinned && zone !== "right" && clusterId === windowClusterId`); every
 * other current activity survives verbatim (incl. live terminal/logs session
 * tabs with their sessionId), appended after the restored tabs; the active
 * tab is kept when it survives; history/recency of kept tabs are preserved.
 *
 * Implementer-owned NEW tests of the fix round — no existing test is edited.
 */
import { describe, expect, it } from "vitest";
import type { WireLayout, WireTab } from "../bindings";
import { mergeRestoredLayout, restoreContextLayout, snapshotContextLayout } from "./layout";
import {
  initialShellState,
  openOutcome,
  shellReducer,
  tabsOf,
  type OpenRequest,
  type ShellState,
} from "./shellStore";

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
const wire = (over: Partial<WireLayout> = {}): WireLayout => ({
  bottomVisible: true,
  rightVisible: true,
  split: null,
  tabs: [],
  ...over,
});

/** A shell with one tab of every persistence class, ids recorded by role. */
function currentShell(): { state: ShellState; ids: Record<string, string> } {
  let state = initialShellState();
  const ids: Record<string, string> = {};
  const open = (key: string, request: OpenRequest): void => {
    const outcome = openOutcome(state, request);
    if (outcome.id === null) throw new Error(`open rejected: ${key}`);
    state = outcome.state;
    ids[key] = outcome.id;
  };
  // Persisted projection: pinned, main/bottom, window cluster.
  open("pinnedMain", { kind: "resources", clusterId: C, namespace: "*", target: "apps/v1/deployments", zone: "main", pinned: true });
  // NOT persisted: unpinned, right zone, other cluster, live sessions.
  open("unpinned", { kind: "workloads", clusterId: C, namespace: "*", target: "v1/pods", zone: "main" });
  open("terminal", { kind: "terminal", clusterId: C, namespace: "default", target: "", zone: "bottom" });
  open("logs", { kind: "logs", clusterId: C, namespace: "default", target: "v1/pods/web-1", zone: "bottom" });
  open("rightPin", { kind: "inspector", clusterId: C, namespace: "*", target: "apps/v1/deployments/api", zone: "right", pinned: true });
  open("otherCluster", { kind: "resources", clusterId: OTHER, namespace: "*", target: "apps/v1/daemonsets", zone: "main", pinned: true });
  state = shellReducer(state, { type: "setSession", id: ids.terminal, sessionId: "t-1" });
  state = shellReducer(state, { type: "setSession", id: ids.logs, sessionId: "l-1" });
  state = shellReducer(state, { type: "focus", id: ids.unpinned });
  return { state, ids };
}

const KEPT = ["unpinned", "terminal", "logs", "rightPin", "otherCluster"] as const;

describe("mergeRestoredLayout (G2 fix round, MED-1)", () => {
  it("keeps every activity the projection would not persist — same id, same object, sessionId intact", () => {
    const { state, ids } = currentShell();
    const restored = restoreContextLayout(wire({ tabs: [wireTab()] }), C);
    const merged = mergeRestoredLayout(state, restored, C);
    for (const key of KEPT) {
      expect(merged.activities[ids[key]], key).toEqual(state.activities[ids[key]]);
    }
    expect(merged.activities[ids.terminal].sessionId).toBe("t-1");
    expect(merged.activities[ids.logs].sessionId).toBe("l-1");
  });

  it("replaces the persisted projection: the old pinned tab is gone, the restored one is pinned and inert", () => {
    const { state, ids } = currentShell();
    const restored = restoreContextLayout(wire({ tabs: [wireTab()] }), C);
    const merged = mergeRestoredLayout(state, restored, C);
    expect(merged.activities[ids.pinnedMain]).toBeUndefined();
    const restoredTabs = tabsOf(merged, "main").filter((a) => a.target === "apps/v1/statefulsets");
    expect(restoredTabs).toHaveLength(1);
    expect(restoredTabs[0].pinned).toBe(true);
    expect(restoredTabs[0].sessionId).toBeNull();
    expect(restoredTabs[0].clusterId).toBe(C);
    expect(restoredTabs[0].id).not.toBe(ids.pinnedMain);
  });

  it("appends kept tabs AFTER the restored tabs of each zone, in their current order", () => {
    const { state, ids } = currentShell();
    const restored = restoreContextLayout(
      wire({ tabs: [wireTab(), wireTab({ kind: "logs", namespace: "default", target: "v1/pods/api-1", zone: "bottom" })] }),
      C,
    );
    const merged = mergeRestoredLayout(state, restored, C);
    const mainIds = tabsOf(merged, "main").map((a) => a.id);
    expect(mainIds).toHaveLength(3);
    expect(merged.activities[mainIds[0]].target).toBe("apps/v1/statefulsets"); // restored first
    expect(mainIds.slice(1)).toEqual([ids.unpinned, ids.otherCluster]);
    const bottomIds = tabsOf(merged, "bottom").map((a) => a.id);
    expect(bottomIds).toHaveLength(3);
    expect(merged.activities[bottomIds[0]].target).toBe("v1/pods/api-1"); // restored first
    expect(bottomIds.slice(1)).toEqual([ids.terminal, ids.logs]);
    expect(tabsOf(merged, "right").map((a) => a.id)).toEqual([ids.rightPin]);
  });

  it("keeps the active tab when it survives; otherwise falls back to the restored active tab", () => {
    const { state, ids } = currentShell();
    const restored = restoreContextLayout(wire({ tabs: [wireTab()] }), C);
    // `unpinned` is the focused main tab (survives the merge).
    const merged = mergeRestoredLayout(state, restored, C);
    expect(merged.zones.main.active).toBe(ids.unpinned);
    expect(merged.zones.bottom.active).toBe(state.zones.bottom.active); // terminal, kept

    // Focus the pinned tab that the restore replaces → restored active wins.
    const focusedPinned = shellReducer(state, { type: "focus", id: ids.pinnedMain });
    const merged2 = mergeRestoredLayout(focusedPinned, restored, C);
    expect(merged2.zones.main.active).not.toBe(ids.pinnedMain);
    expect(merged2.zones.main.active).toBe(merged2.zones.main.tabs[0]);
    expect(merged2.activities[merged2.zones.main.tabs[0]].target).toBe("apps/v1/statefulsets");
  });

  it("preserves history and recency of kept tabs (relative order), dropping replaced ids", () => {
    const { state, ids } = currentShell();
    const keptIds = new Set(KEPT.map((key) => ids[key]));
    const restored = restoreContextLayout(wire({ tabs: [wireTab()] }), C);
    const merged = mergeRestoredLayout(state, restored, C);
    expect(merged.history.filter((id) => keptIds.has(id))).toEqual(state.history.filter((id) => keptIds.has(id)));
    expect(merged.recency.filter((id) => keptIds.has(id))).toEqual(state.recency.filter((id) => keptIds.has(id)));
    // No dangling references; the history position still points at a kept tab
    // (the focused `unpinned` entry survives).
    for (const id of merged.history) expect(merged.activities[id], id).toBeDefined();
    for (const id of merged.recency) expect(merged.activities[id], id).toBeDefined();
    expect(merged.historyIndex).toBeGreaterThanOrEqual(-1);
    expect(merged.historyIndex).toBeLessThan(merged.history.length);
    expect(merged.history[merged.historyIndex]).toBe(ids.unpinned);
    // Restored tabs are part of the recency too (no id is lost or duplicated).
    expect(merged.recency.length).toBe(restored.recency.length + state.recency.filter((id) => keptIds.has(id)).length);
    expect(new Set(merged.recency).size).toBe(merged.recency.length);
  });

  it("never collides ids: restored tabs get fresh ids past current.nextId", () => {
    const { state } = currentShell();
    const restored = restoreContextLayout(wire({ tabs: [wireTab(), wireTab({ target: "apps/v1/daemonsets" })] }), C);
    const merged = mergeRestoredLayout(state, restored, C);
    const allIds = Object.keys(merged.activities);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(merged.nextId).toBeGreaterThan(state.nextId);
    for (const id of allIds) {
      const n = Number(id.slice(2));
      expect(Number.isInteger(n), id).toBe(true);
      expect(n, id).toBeLessThan(merged.nextId);
    }
    for (const zone of ["main", "bottom", "right"] as const) {
      for (const id of merged.zones[zone].tabs) expect(merged.activities[id], id).toBeDefined();
    }
  });

  it("the merged projection equals the restored projection — a reload never re-saves", () => {
    const { state } = currentShell();
    const restored = restoreContextLayout(
      wire({ tabs: [wireTab(), wireTab({ kind: "terminal", namespace: "default", target: "", zone: "bottom" })] }),
      C,
    );
    const merged = mergeRestoredLayout(state, restored, C);
    expect(snapshotContextLayout(merged, C)).toEqual(snapshotContextLayout(restored, C));
  });

  it("takes split + bottom/right visibility from the restored layout; kept groups normalise when unsplit", () => {
    const current = currentShell();
    let state = current.state;
    const ids = current.ids;
    state = shellReducer(state, { type: "splitMain", orientation: "horizontal" });
    state = shellReducer(state, { type: "moveToGroup", id: ids.unpinned, group: 1 });

    // Restored WITHOUT a split: the kept group-1 tab normalises to group 0.
    const unsplit = mergeRestoredLayout(state, restoreContextLayout(wire({ tabs: [wireTab()] }), C), C);
    expect(unsplit.split).toBeNull();
    expect(unsplit.activities[ids.unpinned].group ?? 0).toBe(0);

    // Restored WITH a split: it is installed; kept groups stay valid.
    const splitWire = wire({ split: { orientation: "vertical", ratio: 400 }, tabs: [wireTab(), wireTab({ target: "apps/v1/daemonsets", group: 1 })] });
    const split = mergeRestoredLayout(state, restoreContextLayout(splitWire, C), C);
    expect(split.split).toEqual({ orientation: "vertical", ratio: 400 });
    expect(split.activities[ids.unpinned].group).toBe(1);

    const hidden = mergeRestoredLayout(state, restoreContextLayout(wire({ bottomVisible: false, rightVisible: false }), C), C);
    expect(hidden.zones.bottom.visible).toBe(false);
    expect(hidden.zones.right.visible).toBe(false);
    expect(hidden.zones.main.visible).toBe(true);
  });

  it("an empty restored layout drops only the persisted tabs", () => {
    const { state, ids } = currentShell();
    const merged = mergeRestoredLayout(state, restoreContextLayout(wire(), C), C);
    expect(merged.activities[ids.pinnedMain]).toBeUndefined();
    for (const key of KEPT) expect(merged.activities[ids[key]], key).toEqual(state.activities[ids[key]]);
    expect(snapshotContextLayout(merged, C).tabs).toEqual([]);
  });

  it("does not mutate its inputs", () => {
    const { state } = currentShell();
    const restored = restoreContextLayout(wire({ tabs: [wireTab()] }), C);
    const stateBefore = JSON.stringify(state);
    const restoredBefore = JSON.stringify(restored);
    mergeRestoredLayout(state, restored, C);
    expect(JSON.stringify(state)).toBe(stateBefore);
    expect(JSON.stringify(restored)).toBe(restoredBefore);
  });
});