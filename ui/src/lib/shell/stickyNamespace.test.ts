/**
 * CS-27 acceptance (R-27-a) — `stickyNamespace`: the window's current
 * namespace derived from the most recently active namespaced list tab.
 * openspec/changes/cs-27-ns-sticky-breadcrumb/design.md §stickyNamespace.
 */
import { describe, expect, it } from "vitest";
import { initialShellState, shellReducer, type OpenRequest, type ShellState } from "./shellStore";
import { stickyNamespace } from "./stickyNamespace";

const C = "prod-eu-west";
const CLUSTER_SCOPED = new Set(["v1/nodes", "v1/namespaces"]);
const isNamespaced = (gvr: string) => !CLUSTER_SCOPED.has(gvr) && gvr !== "bogus/v1/thing";

const open = (s: ShellState, r: Partial<OpenRequest> & Pick<OpenRequest, "kind" | "namespace" | "target">): ShellState =>
  shellReducer(s, { type: "open", request: { clusterId: C, ...r } });
const pods = (s: ShellState, namespace: string, clusterId = C) =>
  open(s, { kind: "workloads", namespace, target: "v1/pods", clusterId });
const res = (s: ShellState, gvr: string, namespace: string) => open(s, { kind: "resources", namespace, target: gvr });

describe("stickyNamespace (CS-27, R-27-a)", () => {
  it("null without a bound cluster or without any tab", () => {
    expect(stickyNamespace(initialShellState(), C, isNamespaced)).toBeNull();
    expect(stickyNamespace(pods(initialShellState(), "web"), null, isNamespaced)).toBeNull();
  });

  it("a pods tab gives its namespace", () => {
    expect(stickyNamespace(pods(initialShellState(), "web"), C, isNamespaced)).toBe("web");
  });

  it("a namespaced resources tab (Deployments) gives its namespace, even with no pods tab active", () => {
    let s = pods(initialShellState(), "checkout");
    s = res(s, "apps/v1/deployments", "kube-system");
    expect(stickyNamespace(s, C, isNamespaced)).toBe("kube-system");
  });

  it("the most recently ACTIVE one wins (refocusing an older tab makes it current)", () => {
    let s = pods(initialShellState(), "a");
    s = res(s, "apps/v1/deployments", "b");
    s = pods(s, "a"); // dedupe -> focus the older Pods tab
    expect(stickyNamespace(s, C, isNamespaced)).toBe("a");
  });

  it("all namespaces (*) is preserved on a namespaced list tab", () => {
    let s = pods(initialShellState(), "web");
    s = res(s, "apps/v1/deployments", "*");
    expect(stickyNamespace(s, C, isNamespaced)).toBe("*");
  });

  it("cluster-scoped list tabs never change it, whatever namespace they carry", () => {
    let s = res(initialShellState(), "apps/v1/deployments", "kube-system");
    s = res(s, "v1/nodes", "checkout");
    expect(stickyNamespace(s, C, isNamespaced)).toBe("kube-system");
    s = res(s, "v1/namespaces", "*");
    expect(stickyNamespace(s, C, isNamespaced)).toBe("kube-system");
  });

  it("an unknown gvr is ignored", () => {
    let s = pods(initialShellState(), "web");
    s = res(s, "bogus/v1/thing", "other");
    expect(stickyNamespace(s, C, isNamespaced)).toBe("web");
  });

  it("non-list tabs (inspector, logs, terminal, settings) never change it", () => {
    let s = pods(initialShellState(), "web");
    s = open(s, { kind: "inspector", namespace: "other", target: "pod/x" });
    s = open(s, { kind: "logs", namespace: "other2", target: "pod/x" });
    s = open(s, { kind: "terminal", namespace: "other3", target: "", zone: "bottom" });
    s = open(s, { kind: "settings", namespace: "other4", target: "" });
    expect(stickyNamespace(s, C, isNamespaced)).toBe("web");
  });

  it("tabs of another cluster (stale) are ignored", () => {
    let s = pods(initialShellState(), "web");
    s = pods(s, "elsewhere", "kind-k8x-test");
    expect(stickyNamespace(s, C, isNamespaced)).toBe("web");
    expect(stickyNamespace(s, "other-cluster", isNamespaced)).toBeNull();
  });
});
