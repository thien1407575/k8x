/**
 * CS-18a acceptance tests — activity model helpers
 * (openspec/changes/cs-18a-shell-foundation/design.md §TypeScript; ui-shell §3/§7/§13).
 */
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_KINDS,
  ALL_NAMESPACES,
  ZONES,
  ZONE_LABELS,
  activityTitle,
  closeRequiresConfirm,
  dedupeKey,
  staleLabel,
  tabBadge,
  type Activity,
} from "./activity";

function act(over: Partial<Activity> = {}): Activity {
  return {
    id: "a-1",
    kind: "workloads",
    clusterId: "prod-eu-west",
    namespace: "checkout",
    target: "v1/pods",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

describe("activity model constants (ui-shell §3/§13.1)", () => {
  it("has the closed 13-kind enum including `resources` and `helm`", () => {
    expect([...ACTIVITY_KINDS]).toEqual([
      "overview",
      "workloads",
      "resources",
      "inspector",
      "yaml",
      "diff",
      "logs",
      "terminal",
      "sessions",
      "settings",
      "topology",
      "ai",
      "helm",
    ]);
    expect(ALL_NAMESPACES).toBe("*");
  });

  it("has exactly the three P1 zones with menu labels", () => {
    expect([...ZONES]).toEqual(["main", "bottom", "right"]);
    expect(ZONE_LABELS).toEqual({ main: "Main area", bottom: "Bottom panel", right: "Right sidebar" });
  });
});

describe("activityTitle", () => {
  it("titles the pods view with its pinned namespace", () => {
    expect(activityTitle(act())).toBe("Pods · checkout");
    expect(activityTitle(act({ namespace: ALL_NAMESPACES }))).toBe("Pods · all namespaces");
  });

  it("titles other kinds by kind label, with the target when present", () => {
    expect(activityTitle(act({ kind: "overview", target: "" }))).toBe("Overview");
    expect(activityTitle(act({ kind: "logs", target: "pod/api-1" }))).toBe("Logs · pod/api-1");
    expect(activityTitle(act({ kind: "yaml", target: "deploy/api" }))).toBe("YAML · deploy/api");
    expect(activityTitle(act({ kind: "ai", target: "" }))).toBe("AI");
  });
});

describe("tabBadge / staleLabel (UXR-1)", () => {
  it("shows nothing when the tab is pinned to the window's cluster", () => {
    expect(tabBadge(act(), "prod-eu-west")).toEqual({ contextLabel: null, stale: false });
  });

  it("labels + marks stale a data tab of another cluster", () => {
    expect(tabBadge(act(), "kind-k8x-test")).toEqual({ contextLabel: "prod-eu-west", stale: true });
  });

  it("labels but never marks stale a session tab (keeps running on its pinned context)", () => {
    expect(tabBadge(act({ kind: "logs" }), "kind-k8x-test")).toEqual({
      contextLabel: "prod-eu-west",
      stale: false,
    });
    expect(tabBadge(act({ kind: "terminal" }), null)).toEqual({
      contextLabel: "prod-eu-west",
      stale: false,
    });
  });

  it("treats a window without cluster as a different context", () => {
    expect(tabBadge(act(), null)).toEqual({ contextLabel: "prod-eu-west", stale: true });
  });

  it("formats the stale label of ui-shell §7", () => {
    expect(staleLabel(act(), "kind-k8x-test")).toBe("stale — pinned prod-eu-west ≠ window kind-k8x-test");
    expect(staleLabel(act(), null)).toBe("stale — pinned prod-eu-west ≠ window none");
  });
});

describe("closeRequiresConfirm (W5/W7 fallback, ui-shell §13.3)", () => {
  it("is true only for session kinds that carry a live session", () => {
    expect(closeRequiresConfirm(act({ kind: "terminal", sessionId: "s-1" }))).toBe(true);
    expect(closeRequiresConfirm(act({ kind: "logs", sessionId: "s-2" }))).toBe(true);
    expect(closeRequiresConfirm(act({ kind: "terminal", sessionId: null }))).toBe(false);
    expect(closeRequiresConfirm(act({ kind: "workloads", sessionId: "s-3" }))).toBe(false);
  });
});

describe("dedupeKey (ui-shell §3)", () => {
  it("depends on kind + clusterId + namespace + target + zone only", () => {
    expect(dedupeKey(act({ id: "a-1", pinned: false }))).toBe(dedupeKey(act({ id: "a-9", pinned: true })));
    expect(dedupeKey(act())).not.toBe(dedupeKey(act({ zone: "bottom" })));
    expect(dedupeKey(act())).not.toBe(dedupeKey(act({ namespace: "web" })));
    expect(dedupeKey(act())).not.toBe(dedupeKey(act({ clusterId: "kind-k8x-test" })));
    expect(dedupeKey(act())).not.toBe(dedupeKey(act({ kind: "resources" })));
    expect(dedupeKey(act())).not.toBe(dedupeKey(act({ target: "" })));
  });

  it("cannot collide through separator characters in names", () => {
    const a = dedupeKey(act({ clusterId: "x|y", namespace: "z" }));
    const b = dedupeKey(act({ clusterId: "x", namespace: "y|z" }));
    expect(a).not.toBe(b);
  });
});
