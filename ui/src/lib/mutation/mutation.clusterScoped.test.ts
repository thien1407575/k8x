/**
 * CS-28-3 acceptance — UI helpers for cluster-scoped delete
 * (openspec/changes/cs-28-cluster-scoped-delete/design.md §4.1).
 * Planner-owned — READ-ONLY for implementers. The CS-12 tests in
 * `mutation.test.ts` are unchanged (`actionsFor` still returns [] for
 * cluster-scoped targets).
 */
import { describe, expect, it } from "vitest";
import {
  accessReason,
  actionsFor,
  clusterActionsFor,
  clusterImpact,
  isProtectedClusterObject,
  type ResourceRef,
} from "./mutation";

const c = (group: string, resource: string, name: string, version = "v1"): ResourceRef => ({
  group,
  version,
  resource,
  namespace: null,
  name,
});
const RBAC = "rbac.authorization.k8s.io";

describe("clusterActionsFor", () => {
  it("offers Delete only, for cluster-scoped targets (namespace null or empty)", () => {
    expect(clusterActionsFor(c("", "namespaces", "scratch"))).toEqual(["delete"]);
    expect(clusterActionsFor(c("", "nodes", "worker-1"))).toEqual(["delete"]);
    expect(clusterActionsFor({ ...c("", "nodes", "w"), namespace: "" })).toEqual(["delete"]);
    // Scope is the caller's claim (the backend proves it); never scale/restart.
    expect(clusterActionsFor(c("apps", "deployments", "x"))).toEqual(["delete"]);
  });
  it("offers nothing for namespaced targets", () => {
    expect(clusterActionsFor({ ...c("", "pods", "web-0"), namespace: "shop" })).toEqual([]);
  });
  it("leaves the CS-12 helper untouched", () => {
    expect(actionsFor(c("", "namespaces", "scratch"))).toEqual([]);
  });
});

describe("isProtectedClusterObject (mirrors the backend list)", () => {
  it("protects the system namespaces and system RBAC", () => {
    for (const ns of ["default", "kube-system", "kube-public", "kube-node-lease"]) {
      expect(isProtectedClusterObject(c("", "namespaces", ns))).toBe(true);
    }
    for (const r of ["clusterroles", "clusterrolebindings"]) {
      expect(isProtectedClusterObject(c(RBAC, r, "cluster-admin"))).toBe(true);
      expect(isProtectedClusterObject(c(RBAC, r, "system:node"))).toBe(true);
      expect(isProtectedClusterObject(c(RBAC, r, "scratch-reader"))).toBe(false);
      expect(isProtectedClusterObject(c(RBAC, r, "my-system:x"))).toBe(false);
    }
  });
  it("ignores version, rejects lookalikes", () => {
    expect(isProtectedClusterObject(c(RBAC, "clusterroles", "cluster-admin", "v1beta1"))).toBe(true);
    expect(isProtectedClusterObject(c("example.com", "clusterroles", "cluster-admin"))).toBe(false);
    expect(isProtectedClusterObject(c("", "nodes", "kube-system"))).toBe(false);
    expect(isProtectedClusterObject(c("", "namespaces", "scratch"))).toBe(false);
  });
});

describe("clusterImpact", () => {
  it("classifies high-impact kinds by group + resource", () => {
    const cases: [ResourceRef, string][] = [
      [c("", "namespaces", "scratch"), "namespace"],
      [c("apiextensions.k8s.io", "customresourcedefinitions", "w.example.com"), "crd"],
      [c("", "nodes", "worker-1"), "node"],
      [c("", "persistentvolumes", "pv-1"), "volume"],
      [c("admissionregistration.k8s.io", "validatingwebhookconfigurations", "v"), "webhook"],
      [c("admissionregistration.k8s.io", "mutatingwebhookconfigurations", "m"), "webhook"],
      [c("apiregistration.k8s.io", "apiservices", "v1beta1.metrics.k8s.io"), "apiService"],
      [c(RBAC, "clusterroles", "scratch-reader"), "accessControl"],
      [c(RBAC, "clusterrolebindings", "scratch-binding"), "accessControl"],
    ];
    for (const [target, impact] of cases) expect(clusterImpact(target)).toBe(impact);
  });
  it("returns null for ordinary kinds and lookalike groups", () => {
    expect(clusterImpact(c("storage.k8s.io", "storageclasses", "fast"))).toBeNull();
    expect(clusterImpact(c("example.com", "nodes", "n"))).toBeNull();
    expect(clusterImpact(c("example.com", "namespaces", "n"))).toBeNull();
    expect(clusterImpact({ ...c("", "pods", "p"), namespace: "shop" })).toBeNull();
  });
});

describe("accessReason for cluster-scoped targets", () => {
  it("names verb and resource but no namespace", () => {
    expect(accessReason("delete", c("", "nodes", "worker-1"))).toBe("Not allowed: RBAC denies delete nodes");
    expect(accessReason("delete", { ...c("", "pods", "p"), namespace: "shop" })).toBe(
      "Not allowed: RBAC denies delete pods in namespace shop",
    );
  });
});
