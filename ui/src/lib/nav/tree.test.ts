/**
 * CS-21-1 acceptance - sidebar model (design.md section 21-1; header of
 * ./tree.ts is the contract).
 */
import { describe, expect, it } from "vitest";
import { activeNavId, buildNavTree, navRequest, type NavGroup } from "./tree";
import { buildKindIndex } from "../discovery/kinds";
import { demoDiscovery } from "../mock/demo";
import { MOCK_DISCOVERY } from "../discovery/fixtures";
import type { ApiResourceInfo, ClusterDiscovery } from "../bindings";

const res = (group: string, version: string, resource: string, kind: string, namespaced: boolean): ApiResourceInfo => ({
  group,
  version,
  resource,
  kind,
  singular: kind.toLowerCase(),
  namespaced,
  verbs: ["get", "list", "watch"],
  shortNames: [],
  categories: [],
  preferred: true,
});
const disc = (resources: ApiResourceInfo[]): ClusterDiscovery => ({
  resources,
  staleGroupVersions: [],
  skipped: 0,
  truncated: false,
  fetchedAt: "2026-11-12T10:00:00Z",
});
const tree = (resources: ApiResourceInfo[]) => buildNavTree(buildKindIndex(disc(resources)));
const byId = (t: readonly NavGroup[], id: string) => t.find((g) => g.id === id);
const labels = (g: NavGroup | undefined) => (g?.items ?? []).map((i) => i.label);

describe("buildNavTree", () => {
  it("null index -> []", () => {
    expect(buildNavTree(null)).toEqual([]);
  });

  it("orders groups and items like the FreeLens layout and omits empty groups", () => {
    const t = tree([
      res("apps", "v1", "statefulsets", "StatefulSet", true),
      res("", "v1", "pods", "Pod", true),
      res("apps", "v1", "deployments", "Deployment", true),
      res("", "v1", "nodes", "Node", false),
      res("", "v1", "services", "Service", true),
    ]);
    expect(t.map((g) => g.id)).toEqual(["cluster", "workloads", "network"]);
    expect(labels(byId(t, "cluster"))).toEqual(["Nodes"]);
    expect(labels(byId(t, "workloads"))).toEqual(["Pods", "Deployments", "StatefulSets"]);
    expect(byId(t, "workloads")?.label).toBe("Workloads");
    expect(byId(t, "network")?.items[0]).toEqual({
      id: "v1/services",
      label: "Services",
      target: { type: "resource", gvr: "v1/services" },
      namespaced: true,
    });
  });

  it("Pods is the live-pods item", () => {
    const pods = byId(tree([res("", "v1", "pods", "Pod", true)]), "workloads")?.items[0];
    expect(pods).toEqual({ id: "pods", label: "Pods", target: { type: "pods" }, namespaced: true });
  });

  it("only shows kinds the server serves (non-listable and absent kinds are skipped)", () => {
    const noList = { ...res("apps", "v1", "daemonsets", "DaemonSet", true), verbs: ["get"] };
    const t = tree([res("apps", "v1", "deployments", "Deployment", true), noList]);
    expect(labels(byId(t, "workloads"))).toEqual(["Deployments"]);
  });

  it("is version-agnostic and uses the served version in the gvr", () => {
    const t = tree([res("autoscaling", "v2", "horizontalpodautoscalers", "HorizontalPodAutoscaler", true)]);
    expect(byId(t, "config")?.items[0].target).toEqual({
      type: "resource",
      gvr: "autoscaling/v2/horizontalpodautoscalers",
    });
  });

  it("Custom Resources: Definitions item + one nested group per non-built-in API group", () => {
    const t = tree([
      res("apiextensions.k8s.io", "v1", "customresourcedefinitions", "CustomResourceDefinition", false),
      res("cert-manager.io", "v1", "issuers", "Issuer", true),
      res("cert-manager.io", "v1", "certificates", "Certificate", true),
      res("argoproj.io", "v1alpha1", "applications", "Application", true),
      res("apps", "v1", "deployments", "Deployment", true),
    ]);
    const custom = byId(t, "custom");
    expect(custom?.label).toBe("Custom Resources");
    expect(labels(custom)).toEqual(["Definitions"]);
    expect(custom?.groups.map((g) => g.id)).toEqual(["crd:argoproj.io", "crd:cert-manager.io"]);
    expect(custom?.groups[0].label).toBe("argoproj.io");
    expect(labels(custom?.groups[1])).toEqual(["Certificate", "Issuer"]);
    expect(custom?.groups[1].items[0].target).toEqual({ type: "resource", gvr: "cert-manager.io/v1/certificates" });
    // apiextensions.k8s.io is built in -> not a nested group
    expect(custom?.groups.map((g) => g.id)).not.toContain("crd:apiextensions.k8s.io");
  });

  it("item ids are unique across the whole tree (demo discovery)", () => {
    const t = buildNavTree(buildKindIndex(demoDiscovery()));
    const ids: string[] = [];
    const walk = (g: NavGroup) => {
      g.items.forEach((i) => ids.push(i.id));
      g.groups.forEach(walk);
    };
    t.forEach(walk);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("pods");
    expect(ids).toContain("apps/v1/deployments");
    expect(ids).toContain("cert-manager.io/v1/certificates");
  });

  it("the CS-13a mock discovery still yields a tree (no throw)", () => {
    expect(buildNavTree(buildKindIndex(MOCK_DISCOVERY)).length).toBeGreaterThan(0);
  });
});

describe("navRequest", () => {
  const item = (over: Partial<Parameters<typeof navRequest>[0]> = {}) => ({
    id: "apps/v1/deployments",
    label: "Deployments",
    target: { type: "resource" as const, gvr: "apps/v1/deployments" },
    namespaced: true,
    ...over,
  });

  it("pods -> view.showWorkloads {namespace}", () => {
    expect(navRequest({ id: "pods", label: "Pods", target: { type: "pods" }, namespaced: true }, "checkout")).toEqual({
      id: "view.showWorkloads",
      args: { namespace: "checkout" },
    });
  });

  it("namespaced kind -> view.showResource {gvr, namespace} (also for all namespaces)", () => {
    expect(navRequest(item(), "checkout")).toEqual({
      id: "view.showResource",
      args: { gvr: "apps/v1/deployments", namespace: "checkout" },
    });
    expect(navRequest(item(), "*").args).toEqual({ gvr: "apps/v1/deployments", namespace: "*" });
  });

  it("cluster-scoped kind has no namespace key; never any cluster argument", () => {
    const node = item({ id: "v1/nodes", target: { type: "resource", gvr: "v1/nodes" }, namespaced: false });
    const req = navRequest(node, "checkout");
    expect(req).toEqual({ id: "view.showResource", args: { gvr: "v1/nodes" } });
    expect(Object.keys(req.args)).not.toContain("cluster");
  });
});

describe("activeNavId", () => {
  it("maps tabs to item ids", () => {
    expect(activeNavId({ kind: "workloads", target: "v1/pods" })).toBe("pods");
    expect(activeNavId({ kind: "resources", target: "apps/v1/deployments" })).toBe("apps/v1/deployments");
    expect(activeNavId({ kind: "inspector", target: "pod/x" })).toBeNull();
    expect(activeNavId(null)).toBeNull();
  });
});
