/**
 * CS-17 Step B acceptance tests — pods-table usage scope
 * (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" listScope).
 */
import { describe, expect, it } from "vitest";
import { usageListArgsOf, usageScopeKey } from "./listScope";

describe("usageListArgsOf", () => {
  it("maps a namespaced watch to the same namespace", () => {
    expect(
      usageListArgsOf({ clusterId: "kind-k8x-test", namespace: "checkout", allNamespaces: false, allowLarge: false }),
    ).toEqual({ clusterId: "kind-k8x-test", namespace: "checkout", allNamespaces: false, labelSelector: null });
  });

  it("an all-namespaces watch never sends a namespace", () => {
    expect(
      usageListArgsOf({ clusterId: "c", namespace: "checkout", allNamespaces: true, allowLarge: true }),
    ).toEqual({ clusterId: "c", namespace: null, allNamespaces: true, labelSelector: null });
  });

  it("no namespace and not all-namespaces → null (connection default)", () => {
    expect(usageListArgsOf({ clusterId: "c", allNamespaces: false, allowLarge: false })).toEqual({
      clusterId: "c",
      namespace: null,
      allNamespaces: false,
      labelSelector: null,
    });
  });

  it("passes the label selector, drops the field selector; empty selector → null", () => {
    expect(
      usageListArgsOf({
        clusterId: "c",
        namespace: "web",
        allNamespaces: false,
        allowLarge: false,
        labelSelector: "app=web,tier!=db",
        fieldSelector: "status.phase!=Running",
      }),
    ).toEqual({ clusterId: "c", namespace: "web", allNamespaces: false, labelSelector: "app=web,tier!=db" });
    expect(
      usageListArgsOf({ clusterId: "c", namespace: "web", allNamespaces: false, allowLarge: false, labelSelector: "" })
        .labelSelector,
    ).toBeNull();
  });
});

describe("usageScopeKey", () => {
  const base = { clusterId: "c", namespace: "web", allNamespaces: false, labelSelector: null };

  it("equal content → equal key (fresh objects)", () => {
    expect(usageScopeKey({ ...base })).toBe(usageScopeKey({ ...base }));
  });

  it("every field takes part in the identity", () => {
    const keys = new Set([
      usageScopeKey(base),
      usageScopeKey({ ...base, clusterId: "d" }),
      usageScopeKey({ ...base, namespace: "api" }),
      usageScopeKey({ ...base, namespace: null }),
      usageScopeKey({ ...base, namespace: null, allNamespaces: true }),
      usageScopeKey({ ...base, labelSelector: "app=web" }),
    ]);
    expect(keys.size).toBe(6);
  });

  it("is not fooled by separators inside values", () => {
    expect(usageScopeKey({ ...base, namespace: "a", labelSelector: "b" })).not.toBe(
      usageScopeKey({ ...base, namespace: "a\u0000b", labelSelector: null }),
    );
  });
});
