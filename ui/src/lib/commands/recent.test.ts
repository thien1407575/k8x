/**
 * CS-16b acceptance — recent + pinned (ui-shell §5.1 UXR-27; in-session
 * only, persistence = CS-07; openspec/changes/cs-16b-resource-goto/design.md §recent.ts).
 */
import { describe, expect, it } from "vitest";
import type { PaletteRequest } from "./palette";
import {
  EMPTY_RECENT,
  PINNED_LIMIT,
  RECENT_LIMIT,
  recentEntryOf,
  recentFor,
  recordRecent,
  togglePinned,
  type RecentEntry,
} from "./recent";

const show = (args: PaletteRequest["args"]): PaletteRequest => ({ id: "view.showResource", args });
const entry = (request: PaletteRequest, clusterId = "prod-eu-west"): RecentEntry => {
  const e = recentEntryOf(request, clusterId);
  if (e === null) throw new Error("expected an entry");
  return e;
};

describe("recentEntryOf", () => {
  it("objects, kinds, pods and namespaces become entries", () => {
    expect(recentEntryOf(show({ gvr: "apps/v1/deployments", namespace: "checkout", select: "api" }), "prod-eu-west")).toMatchObject({
      clusterId: "prod-eu-west",
      label: "api",
      detail: "deployments · checkout",
      request: { id: "view.showResource", args: { gvr: "apps/v1/deployments", namespace: "checkout", select: "api" } },
    });
    expect(recentEntryOf(show({ gvr: "v1/nodes", namespace: "*" }), "c")).toMatchObject({
      label: "nodes",
      detail: "all namespaces",
    });
    expect(recentEntryOf(show({ gvr: "cert-manager.io/v1/certificates" }), "c")).toMatchObject({
      label: "certificates",
      detail: "",
    });
    expect(recentEntryOf({ id: "view.showWorkloads", args: { namespace: "web" } }, "c")).toMatchObject({
      label: "Pods",
      detail: "web",
    });
    expect(recentEntryOf({ id: "view.showWorkloads", args: {} }, "c")).toMatchObject({ detail: "current namespace" });
    expect(recentEntryOf({ id: "resource.openInspector", args: { namespace: "web", name: "nginx-abc" } }, "c")).toMatchObject({
      label: "nginx-abc",
      detail: "pods · web",
    });
    expect(recentEntryOf({ id: "workbench.switchNamespace", args: { namespace: "*" } }, "c")).toMatchObject({
      label: "All namespaces",
      detail: "namespace",
    });
  });

  it("pickers, contexts and other commands are not recorded", () => {
    expect(recentEntryOf({ id: "workbench.switchNamespace", args: {} }, "c")).toBeNull();
    expect(recentEntryOf({ id: "workbench.switchContext", args: { context: "prod" } }, "c")).toBeNull();
    expect(recentEntryOf({ id: "workbench.navigateBack", args: {} }, "c")).toBeNull();
    expect(recentEntryOf({ id: "resource.logs", args: { namespace: "web", name: "x" } }, "c")).toBeNull();
  });

  it("equal requests share a key whatever the arg order", () => {
    const a = entry(show({ gvr: "apps/v1/deployments", namespace: "checkout", select: "api" }));
    const b = entry(show({ select: "api", namespace: "checkout", gvr: "apps/v1/deployments" }));
    expect(a.key).toBe(b.key);
    expect(entry(show({ gvr: "apps/v1/deployments", namespace: "web", select: "api" })).key).not.toBe(a.key);
  });
});

describe("recordRecent", () => {
  it("newest first, move-to-front dedupe, never mutates", () => {
    const a = entry(show({ gvr: "v1/configmaps" }));
    const b = entry(show({ gvr: "v1/services" }));
    const s1 = recordRecent(EMPTY_RECENT, a);
    const s2 = recordRecent(s1, b);
    const s3 = recordRecent(s2, a);
    expect(recentFor(s3, "prod-eu-west").recent.map((e) => e.label)).toEqual(["configmaps", "services"]);
    expect(recentFor(s1, "prod-eu-west").recent.map((e) => e.label)).toEqual(["configmaps"]);
    expect(EMPTY_RECENT).toEqual({ recent: [], pinned: [] });
  });

  it("keeps RECENT_LIMIT per cluster", () => {
    let s = EMPTY_RECENT;
    for (let i = 0; i < RECENT_LIMIT + 3; i += 1) s = recordRecent(s, entry(show({ gvr: `v1/kind${i}s` })));
    s = recordRecent(s, entry(show({ gvr: "v1/services" }), "kind-k8x-test"));
    const prod = recentFor(s, "prod-eu-west").recent;
    expect(prod).toHaveLength(RECENT_LIMIT);
    expect(prod[0].label).toBe(`kind${RECENT_LIMIT + 2}s`);
    expect(recentFor(s, "kind-k8x-test").recent.map((e) => e.label)).toEqual(["services"]);
  });
});

describe("togglePinned / recentFor", () => {
  it("pins in order, unpins, and hides pinned entries from recent", () => {
    const a = entry(show({ gvr: "v1/configmaps" }));
    const b = entry(show({ gvr: "v1/services" }));
    let s = recordRecent(recordRecent(EMPTY_RECENT, a), b);
    s = togglePinned(s, b);
    s = togglePinned(s, a);
    expect(recentFor(s, "prod-eu-west")).toEqual({ pinned: [b, a], recent: [] });
    s = togglePinned(s, b);
    expect(recentFor(s, "prod-eu-west").pinned).toEqual([a]);
    expect(recentFor(s, "prod-eu-west").recent.map((e) => e.label)).toEqual(["services"]);
  });

  it("an entry of cluster A never shows on cluster B (UXR-1)", () => {
    const s = togglePinned(recordRecent(EMPTY_RECENT, entry(show({ gvr: "v1/configmaps" }))), entry(show({ gvr: "v1/services" })));
    expect(recentFor(s, "kind-k8x-test")).toEqual({ pinned: [], recent: [] });
  });

  it("caps pins at PINNED_LIMIT per cluster (extra pin = same state)", () => {
    let s = EMPTY_RECENT;
    for (let i = 0; i < PINNED_LIMIT; i += 1) s = togglePinned(s, entry(show({ gvr: `v1/kind${i}s` })));
    const full = s;
    expect(togglePinned(full, entry(show({ gvr: "v1/extras" })))).toBe(full);
    expect(recentFor(togglePinned(full, entry(show({ gvr: "v1/extras" }), "other")), "other").pinned).toHaveLength(1);
  });
});
