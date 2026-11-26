/**
 * CS-43 acceptance — namespace scope model (openspec/changes/cs-43-namespace-scope).
 * Planner-owned, READ-ONLY for implementers. Red today: the module is a stub
 * that throws "CS-43: not implemented".
 */
import { describe, expect, it } from "vitest";
import { initialShellState, shellReducer, type ShellState } from "./shellStore";
import { filterNamespaces, listHeader, rescopedRoute, scopeControlState, scopeTabOf } from "./namespaceScope";

const C = "kiri-dev";
const CLUSTER_KINDS = new Set(["v1/nodes", "v1/namespaces", "rbac.authorization.k8s.io/v1/clusterroles"]);
const isNamespaced = (gvr: string): boolean => gvr.includes("/") && !CLUSTER_KINDS.has(gvr);
const labelOf = (gvr: string): string => (gvr === "v1/nodes" ? "Nodes" : gvr === "v1/namespaces" ? "Namespaces" : "Deployments");

function open(s: ShellState, kind: "workloads" | "resources" | "inspector" | "logs", namespace: string, target: string) {
  return shellReducer(s, { type: "open", request: { kind, clusterId: C, namespace, target } });
}

describe("scopeControlState (R-43-3, R-43-4)", () => {
  it("a namespaced list tab: enabled, label = its namespace, retargets itself", () => {
    const s = open(initialShellState(), "resources", "checkout", "apps/v1/deployments");
    const c = scopeControlState(s, C, isNamespaced, labelOf);
    expect(c).toEqual({ enabled: true, label: "checkout", targetId: "a-1" });
  });

  it("`*` reads `All namespaces`", () => {
    const s = open(initialShellState(), "workloads", "*", "v1/pods");
    expect(scopeControlState(s, C, isNamespaced, labelOf)).toMatchObject({ enabled: true, label: "All namespaces" });
  });

  it("a cluster-scoped list tab: disabled with a reason that names the kind", () => {
    const s = open(initialShellState(), "resources", "*", "v1/nodes");
    const c = scopeControlState(s, C, isNamespaced, labelOf);
    expect(c.enabled).toBe(false);
    if (!c.enabled) {
      expect(c.label).toBe("n/a · cluster-scoped");
      expect(c.reason).toBe("Nodes are cluster-scoped, so the namespace scope does not apply.");
    }
  });

  it("a node inspector (obj/<cluster-scoped gvr>@name) is disabled the same way", () => {
    let s = open(initialShellState(), "resources", "checkout", "apps/v1/deployments");
    s = open(s, "inspector", "*", "obj/v1/nodes@node-c");
    const c = scopeControlState(s, C, isNamespaced, labelOf);
    expect(c.enabled).toBe(false);
  });

  it("a pod inspector / logs tab stays enabled and retargets the last namespaced list tab", () => {
    let s = open(initialShellState(), "workloads", "checkout", "v1/pods");
    s = open(s, "inspector", "checkout", "pod/checkout-api-1");
    const c = scopeControlState(s, C, isNamespaced, labelOf);
    expect(c).toEqual({ enabled: true, label: "checkout", targetId: "a-1" });
  });

  it("no namespaced list tab and a non-list focus: disabled with a reason; no cluster: disabled", () => {
    const s = open(initialShellState(), "inspector", "*", "obj/v1/nodes@n1");
    expect(scopeControlState(s, C, isNamespaced, labelOf).enabled).toBe(false);
    const none = scopeControlState(initialShellState(), null, isNamespaced, labelOf);
    expect(none.enabled).toBe(false);
    if (!none.enabled) expect(none.reason).toBe("Connect to a cluster first");
  });
});

describe("scopeTabOf", () => {
  it("is null without a cluster or a namespaced list tab; ignores tabs of another cluster", () => {
    expect(scopeTabOf(initialShellState(), C, isNamespaced)).toBeNull();
    const s = open(initialShellState(), "workloads", "a", "v1/pods");
    expect(scopeTabOf(s, null, isNamespaced)).toBeNull();
    expect(scopeTabOf(s, "other", isNamespaced)).toBeNull();
    expect(scopeTabOf(s, C, isNamespaced)?.id).toBe("a-1");
  });
});

describe("filterNamespaces (R-43-2: full list before typing)", () => {
  const names = ["checkout", "default", "kube-system", "payments"];
  it("blank query returns every name in order; whitespace-only counts as blank", () => {
    expect(filterNamespaces(names, "")).toEqual(names);
    expect(filterNamespaces(names, "   ")).toEqual(names);
  });
  it("case-insensitive substring; no match → empty", () => {
    expect(filterNamespaces(names, "KUBE")).toEqual(["kube-system"]);
    expect(filterNamespaces(names, "ec")).toEqual(["checkout"]);
    expect(filterNamespaces(names, "zzz")).toEqual([]);
  });
  it("never mutates the input", () => {
    const copy = [...names];
    filterNamespaces(names, "e");
    expect(names).toEqual(copy);
  });
});

describe("listHeader (R-43-5: header and count match the data)", () => {
  it("namespaced + namespace: scope is the pin, count is the rows shown", () => {
    expect(listHeader({ kindLabel: "Deployments", namespaced: true, namespace: "checkout", rowCount: 7 })).toEqual({
      title: "Deployments",
      scope: "checkout",
      count: 7,
    });
  });
  it("`*` → all namespaces; cluster-scoped kind → cluster-scoped whatever the pin says", () => {
    expect(listHeader({ kindLabel: "Pods", namespaced: true, namespace: "*", rowCount: 0 }).scope).toBe("all namespaces");
    expect(listHeader({ kindLabel: "Nodes", namespaced: false, namespace: "checkout", rowCount: 3 }).scope).toBe(
      "cluster-scoped",
    );
  });
});

describe("rescopedRoute (R-43-6: the filter's -n/-A must not contradict the new pin)", () => {
  it("drops ns= and keeps everything else", () => {
    expect(rescopedRoute("ns=web&l=app%3Dweb")).toBe("l=app%3Dweb");
    expect(rescopedRoute("ns=*&sort=.metadata.name")).toBe("sort=.metadata.name");
  });
  it("only a scope → empty; no route / empty route → empty; unchanged when there is no ns=", () => {
    expect(rescopedRoute("ns=web")).toBe("");
    expect(rescopedRoute(undefined)).toBe("");
    expect(rescopedRoute("")).toBe("");
    expect(rescopedRoute("l=app%3Dweb")).toBe("l=app%3Dweb");
  });
  it("an undecodable route is dropped (never echoed)", () => {
    expect(rescopedRoute("ns=Bad_NS&zz")).toBe("");
  });
});
