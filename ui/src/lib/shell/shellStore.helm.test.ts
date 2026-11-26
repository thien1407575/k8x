/**
 * CS-53 (G1 fix round 1, item 1) acceptance — the helm-only shell mechanism:
 * `findHelmTab` (find a Helm tab regardless of its target), the `setHelmView`
 * action (retarget / re-scope a Helm tab in place) and "helm is NOT a preview
 * kind". design.md §1a. Planner-owned, READ-ONLY for implementers.
 *
 * Fails today: "helm" is not an ActivityKind (the reducer refuses to open it),
 * `findHelmTab` is not exported and `setHelmView` is not a ShellAction. The
 * helm-specific pieces are reached through `unknown` casts so this file
 * compiles before the slice lands.
 */
import { describe, expect, it } from "vitest";
import * as store from "./shellStore";
import { initialShellState, isPreviewActivity, previewIdOf, shellReducer, type OpenRequest, type ShellAction, type ShellState } from "./shellStore";

const CLUSTER = "kiri-dev";

type FindHelmTab = (state: ShellState, clusterId: string, namespace: string) => string | null;
const findHelmTab: FindHelmTab = (state, clusterId, namespace) =>
  (store as unknown as { findHelmTab: FindHelmTab }).findHelmTab(state, clusterId, namespace);

const helmReq = (over: Partial<OpenRequest> & { namespace: string }): OpenRequest =>
  ({ kind: "helm", clusterId: CLUSTER, target: "", ...over }) as unknown as OpenRequest;

const openHelm = (state: ShellState, over: Partial<OpenRequest> & { namespace: string }, newTab = false): ShellState =>
  shellReducer(state, { type: "open", request: helmReq(over), ...(newTab ? { newTab: true } : {}) });

const setView = (state: ShellState, id: string, namespace: string, target: string): ShellState =>
  shellReducer(state, { type: "setHelmView", id, namespace, target } as unknown as ShellAction);

describe("findHelmTab (one Helm tab per cluster+namespace, release lives in target)", () => {
  it("finds the tab of that cluster+namespace whatever its target is", () => {
    const s = openHelm(initialShellState(), { namespace: "shop", target: "release/shop/checkout-api" });
    expect(findHelmTab(s, CLUSTER, "shop")).toBe("a-1");
  });

  it("finds a tab with an empty (list) target too", () => {
    const s = openHelm(initialShellState(), { namespace: "*" });
    expect(findHelmTab(s, CLUSTER, "*")).toBe("a-1");
  });

  it("null for another namespace, another cluster, or no Helm tab at all", () => {
    const s = openHelm(initialShellState(), { namespace: "shop" });
    expect(findHelmTab(s, CLUSTER, "other")).toBeNull();
    expect(findHelmTab(s, "kind-other", "shop")).toBeNull();
    expect(findHelmTab(initialShellState(), CLUSTER, "shop")).toBeNull();
  });

  it("ignores helm tabs outside main", () => {
    const s = openHelm(initialShellState(), { namespace: "shop", zone: "bottom" });
    expect(s.activities["a-1"]?.kind).toBe("helm");
    expect(findHelmTab(s, CLUSTER, "shop")).toBeNull();
  });
});

describe("setHelmView", () => {
  it("retargets the same tab in place: id, zone order, focus, history and recency untouched", () => {
    let s = openHelm(initialShellState(), { namespace: "shop" });
    s = shellReducer(s, { type: "open", request: { kind: "workloads", clusterId: CLUSTER, namespace: "shop", target: "v1/pods" } });
    const before = s;
    const after = setView(s, "a-1", "shop", "release/shop/checkout-api");
    expect(after.activities["a-1"]?.target).toBe("release/shop/checkout-api");
    expect(after.activities["a-1"]?.namespace).toBe("shop");
    expect(after.zones).toEqual(before.zones);
    expect(after.history).toEqual(before.history);
    expect(after.historyIndex).toBe(before.historyIndex);
    expect(after.recency).toEqual(before.recency);
    expect(after.focusedZone).toBe(before.focusedZone);
    expect(Object.keys(after.activities)).toEqual(Object.keys(before.activities));
  });

  it("an empty target goes back to the release list", () => {
    let s = openHelm(initialShellState(), { namespace: "shop", target: "release/shop/checkout-api" });
    s = setView(s, "a-1", "shop", "");
    expect(s.activities["a-1"]?.target).toBe("");
  });

  it("re-scopes the tab: 'Show all namespaces' sets namespace to '*'; a release stays selectable", () => {
    let s = openHelm(initialShellState(), { namespace: "shop" });
    s = setView(s, "a-1", "*", "");
    expect(s.activities["a-1"]?.namespace).toBe("*");
    s = setView(s, "a-1", "*", "release/shop/checkout-api");
    expect(s.activities["a-1"]?.target).toBe("release/shop/checkout-api");
    expect(findHelmTab(s, CLUSTER, "*")).toBe("a-1");
    expect(findHelmTab(s, CLUSTER, "shop")).toBeNull();
  });

  it("refuses a release whose namespace differs from a single-namespace scope (same state)", () => {
    const s = openHelm(initialShellState(), { namespace: "shop" });
    expect(setView(s, "a-1", "shop", "release/other/api")).toBe(s);
    // re-scoping to another namespace with a stale release target is refused too
    const t = openHelm(initialShellState(), { namespace: "*", target: "release/shop/api" });
    expect(setView(t, "a-1", "other", "release/shop/api")).toBe(t);
  });

  it("refuses invalid input with the SAME state object", () => {
    const s = openHelm(initialShellState(), { namespace: "shop" });
    for (const target of ["release/shop", "release/shop/api/extra", "pods/shop/api", "release/shop/..", "release/shop/a b", "release//api", "release/*/api", "release/shop/a?b"]) {
      expect(setView(s, "a-1", "shop", target)).toBe(s);
    }
    expect(setView(s, "a-1", "Bad NS", "")).toBe(s);
    expect(setView(s, "a-1", "", "")).toBe(s);
  });

  it("unknown id, another kind, or an unchanged view → the same state", () => {
    let s = openHelm(initialShellState(), { namespace: "shop" });
    s = shellReducer(s, { type: "open", request: { kind: "workloads", clusterId: CLUSTER, namespace: "shop", target: "v1/pods" } });
    expect(setView(s, "a-99", "shop", "")).toBe(s);
    expect(setView(s, "a-2", "shop", "")).toBe(s);
    expect(setView(s, "a-1", "shop", "")).toBe(s);
  });
});

describe("helm is not a preview kind (a click opens/activates the single Helm tab)", () => {
  it("a helm tab is never the preview tab and never replaces one", () => {
    let s = shellReducer(initialShellState(), {
      type: "open",
      request: { kind: "resources", clusterId: CLUSTER, namespace: "shop", target: "v1/services", preview: true },
    });
    const previewId = previewIdOf(s, "main");
    expect(previewId).toBe("a-1");
    s = openHelm(s, { namespace: "shop", preview: true } as Partial<OpenRequest> & { namespace: string });
    expect(s.activities["a-2"]?.kind).toBe("helm");
    expect(previewIdOf(s, "main")).toBe("a-1");
    expect(s.activities["a-1"]?.kind).toBe("resources");
    expect(isPreviewActivity(s.activities["a-2"]!)).toBe(false);
  });
});
