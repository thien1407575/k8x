/**
 * CS-16b acceptance — breadcrumb model (ui-shell §5.1 UXR-27, DECISIONS #34;
 * openspec/changes/cs-16b-resource-goto/design.md §breadcrumb.ts).
 */
import { describe, expect, it } from "vitest";
import type { Activity } from "../shell/activity";
import { breadcrumbOf } from "./breadcrumb";
import { COMMANDS } from "./registry";
import { validateArgs } from "./schema";

const act = (over: Partial<Activity>): Activity => ({
  id: "a-1",
  kind: "workloads",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "v1/pods",
  zone: "main",
  pinned: false,
  sessionId: null,
  ...over,
});

describe("breadcrumbOf", () => {
  it("nothing without a connected window", () => {
    expect(breadcrumbOf(act({}), null)).toEqual([]);
    expect(breadcrumbOf(null, null)).toEqual([]);
  });

  // R-27-b ruling (maintainer report 2026-11-19): the cluster is the ClusterBanner's, never a crumb.
  it("empty without a main tab, for a stale tab, or for other kinds; never a cluster crumb", () => {
    expect(breadcrumbOf(null, "prod-eu-west")).toEqual([]);
    expect(breadcrumbOf(act({ clusterId: "kind-k8x-test" }), "prod-eu-west")).toEqual([]);
    expect(breadcrumbOf(act({ kind: "settings", target: "" }), "prod-eu-west")).toEqual([]);
  });

  it("pods: namespace ▸ pods", () => {
    expect(breadcrumbOf(act({}), "prod-eu-west")).toEqual([
      { level: "namespace", text: "checkout", request: { id: "workbench.switchNamespace", args: {} } },
      { level: "kind", text: "pods", request: { id: "workbench.showPalette", args: { text: "", namespace: "checkout" } } },
    ]);
    expect(breadcrumbOf(act({ namespace: "*" }), "prod-eu-west")[0].text).toBe("all namespaces");
  });

  it("resources: changing the namespace keeps the kind, changing the kind keeps the namespace", () => {
    expect(breadcrumbOf(act({ kind: "resources", target: "apps/v1/deployments" }), "prod-eu-west")).toEqual([
      {
        level: "namespace",
        text: "checkout",
        request: { id: "workbench.showPalette", args: { text: ":ns ", gvr: "apps/v1/deployments" } },
      },
      { level: "kind", text: "deployments", request: { id: "workbench.showPalette", args: { text: "", namespace: "checkout" } } },
    ]);
    expect(breadcrumbOf(act({ kind: "resources", target: "../../etc" }), "prod-eu-west")).toEqual([]);
  });

  it("inspector / logs of a pod add the name level (object search in that namespace)", () => {
    const crumbs = breadcrumbOf(act({ kind: "inspector", target: "pod/nginx-abc", namespace: "web", zone: "main" }), "prod-eu-west");
    expect(crumbs.map((c) => [c.level, c.text])).toEqual([
      ["namespace", "web"],
      ["kind", "pods"],
      ["name", "nginx-abc"],
    ]);
    expect(crumbs[2].request).toEqual({ id: "workbench.showPalette", args: { text: ":pods -n web " } });
    expect(breadcrumbOf(act({ kind: "logs", target: "pod/x", namespace: "web" }), "prod-eu-west")).toHaveLength(3);
  });

  it("every request validates against the registry and never names a cluster (DECISIONS #34)", () => {
    const all = [
      ...breadcrumbOf(act({}), "prod-eu-west"),
      ...breadcrumbOf(act({ kind: "resources", target: "cert-manager.io/v1/certificates", namespace: "*" }), "prod-eu-west"),
      ...breadcrumbOf(act({ kind: "inspector", target: "pod/nginx-abc", namespace: "web" }), "prod-eu-west"),
    ];
    expect(all).toHaveLength(2 + 2 + 3);
    for (const c of all) {
      const desc = COMMANDS.find((d) => d.id === c.request.id);
      expect(desc, c.request.id).toBeDefined();
      expect(validateArgs(desc!.args, c.request.args).ok, JSON.stringify(c.request)).toBe(true);
      expect(Object.keys(c.request.args)).not.toContain("context");
      expect(Object.keys(c.request.args)).not.toContain("clusterId");
    }
  });

  it("hostile names are carried as plain text", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const crumbs = breadcrumbOf(act({ clusterId: evil }), evil);
    expect(crumbs.map((c) => String(c.level))).toEqual(["namespace", "kind"]);
    expect(JSON.stringify(crumbs)).not.toContain(evil);
  });
});
