/**
 * CS-53 acceptance — breadcrumb of the Helm tab (design.md §3, R-53-3). Planner-owned, READ-ONLY.
 * Fails today: `breadcrumbOf` returns [] for kind "helm" (the crumb is stale / absent).
 */
import { describe, expect, it } from "vitest";
import { breadcrumbOf } from "./breadcrumb";
import type { Activity } from "../shell/activity";

const helm = (over: Partial<Activity> = {}): Activity =>
  ({
    id: "a-1",
    kind: "helm",
    clusterId: "kiri-dev",
    namespace: "shop",
    target: "",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  }) as Activity;

describe("breadcrumbOf — helm tab", () => {
  it("list: namespace ▸ Helm releases (cluster is never a crumb)", () => {
    const c = breadcrumbOf(helm(), "kiri-dev");
    expect(c.map((x) => [x.level, x.text])).toEqual([
      ["namespace", "shop"],
      ["kind", "Helm releases"],
    ]);
  });

  it("all namespaces text", () => {
    const c = breadcrumbOf(helm({ namespace: "*" }), "kiri-dev");
    expect(c[0]?.text).toBe("all namespaces");
  });

  it("detail target release/<ns>/<name>: adds the release name as the last crumb", () => {
    const c = breadcrumbOf(helm({ namespace: "*", target: "release/shop/checkout-api" }), "kiri-dev");
    expect(c.map((x) => [x.level, x.text])).toEqual([
      ["namespace", "all namespaces"],
      ["kind", "Helm releases"],
      ["name", "checkout-api"],
    ]);
  });

  it("stale tab (other cluster) or no window context: no crumbs", () => {
    expect(breadcrumbOf(helm({ clusterId: "other" }), "kiri-dev")).toEqual([]);
    expect(breadcrumbOf(helm(), null)).toEqual([]);
  });

  it("no crumb request names a cluster (DECISIONS #34)", () => {
    for (const c of breadcrumbOf(helm({ target: "release/shop/x" }), "kiri-dev")) {
      expect(JSON.stringify(c.request)).not.toMatch(/cluster|context/i);
    }
  });
});
