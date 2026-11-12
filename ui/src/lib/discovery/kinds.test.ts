/**
 * CS-13a-1 acceptance tests — kind index, search and kubectl-style resolve
 * (openspec/changes/cs-13a-discovery-generic-table/design.md §UI lib;
 * contract in `kinds.ts`).
 */
import { describe, expect, it } from "vitest";
import type { ApiResourceInfo, ClusterDiscovery } from "../api";
import { MOCK_DISCOVERY } from "./fixtures";
import {
  KIND_SEARCH_LIMIT,
  buildKindIndex,
  gvrKey,
  isBuiltInGroup,
  parseGvrKey,
  resolveResource,
  searchKinds,
} from "./kinds";

const index = () => buildKindIndex(MOCK_DISCOVERY);
const keys = (entries: { key: string }[]) => entries.map((e) => e.key);

describe("gvr keys", () => {
  it("formats core and grouped resources like WatchBatch.gvr", () => {
    expect(KIND_SEARCH_LIMIT).toBe(50);
    expect(gvrKey({ group: "", version: "v1", resource: "pods" })).toBe("v1/pods");
    expect(gvrKey({ group: "apps", version: "v1", resource: "deployments" })).toBe("apps/v1/deployments");
    expect(gvrKey({ group: "cert-manager.io", version: "v1", resource: "certificates" })).toBe(
      "cert-manager.io/v1/certificates",
    );
  });

  it("parses valid keys and round-trips", () => {
    expect(parseGvrKey("v1/pods")).toEqual({ group: "", version: "v1", resource: "pods" });
    expect(parseGvrKey("apps/v1/deployments")).toEqual({ group: "apps", version: "v1", resource: "deployments" });
    expect(parseGvrKey("example.io/v2beta1/widgets")).toEqual({
      group: "example.io",
      version: "v2beta1",
      resource: "widgets",
    });
    for (const r of MOCK_DISCOVERY.resources) {
      expect(parseGvrKey(gvrKey(r))).toEqual({ group: r.group, version: r.version, resource: r.resource });
    }
  });

  it("rejects anything that could not have come from discovery", () => {
    for (const bad of [
      "",
      "v1",
      "pods",
      "/v1/pods",
      "apps//deployments",
      "a/b/c/d",
      "Apps/v1/deployments",
      "apps/V1/deployments",
      "apps/1v/deployments",
      "apps/v1/Deployments",
      "v1/pods?watch=1",
      "v1/pods/../secrets",
      "apps/v1/deploy ments",
    ]) {
      expect(parseGvrKey(bad), bad).toBeNull();
    }
  });

  it("classifies built-in groups", () => {
    for (const g of ["", "apps", "batch", "networking.k8s.io", "rbac.authorization.k8s.io"]) {
      expect(isBuiltInGroup(g), g).toBe(true);
    }
    for (const g of ["cert-manager.io", "example.io", "monitoring.coreos.com", "k8s.io.evil.com"]) {
      expect(isBuiltInGroup(g), g).toBe(false);
    }
  });
});

describe("buildKindIndex", () => {
  it("indexes preferred listable kinds and keeps every listable version by key", () => {
    const idx = index();
    const ks = keys([...idx.entries]);
    expect(ks).not.toContain("v1/bindings");
    expect(ks).not.toContain("example.io/v1/certificates");
    expect(ks).toContain("example.io/v2/certificates");
    expect(ks).toHaveLength(13);
    expect(idx.byKey.get("example.io/v1/certificates")?.info.preferred).toBe(false);
    expect(idx.byKey.has("v1/bindings")).toBe(false);
    expect(idx.byKey.size).toBe(14);
  });

  it("orders built-in first, then kind, then group", () => {
    const labels = index().entries.map((e) => e.label);
    expect(labels).toEqual([
      "ConfigMap",
      "Deployment",
      "Ingress",
      "Job",
      "Namespace",
      "Node",
      "Pod",
      "Secret",
      "Service",
      "StatefulSet",
      "Certificate (cert-manager.io)",
      "Certificate (example.io)",
      "Widget",
    ]);
    const pod = index().entries.find((e) => e.key === "v1/pods");
    expect(pod?.builtIn).toBe(true);
    expect(pod?.info.shortNames).toEqual(["po"]);
  });

  it("labels an ambiguous core kind as core", () => {
    const d: ClusterDiscovery = {
      ...MOCK_DISCOVERY,
      resources: [
        ...MOCK_DISCOVERY.resources,
        { ...MOCK_DISCOVERY.resources[0], group: "acme.dev", resource: "pods", kind: "pod" } as ApiResourceInfo,
      ],
    };
    const labels = buildKindIndex(d).entries.map((e) => e.label);
    expect(labels).toContain("Pod (core)");
    expect(labels).toContain("pod (acme.dev)");
  });
});

describe("searchKinds", () => {
  it("ranks exact short names, plurals and kinds first", () => {
    expect(keys(searchKinds(index(), "po"))[0]).toBe("v1/pods");
    expect(keys(searchKinds(index(), "deploy"))[0]).toBe("apps/v1/deployments");
    expect(keys(searchKinds(index(), "  PO "))[0]).toBe("v1/pods");
    expect(keys(searchKinds(index(), "pod"))[0]).toBe("v1/pods");
    expect(keys(searchKinds(index(), "apps/v1/deployments"))).toEqual(["apps/v1/deployments"]);
  });

  it("puts the exact short-name owner before prefix matches of the same name", () => {
    expect(keys(searchKinds(index(), "cert"))).toEqual(["cert-manager.io/v1/certificates", "example.io/v2/certificates"]);
    expect(keys(searchKinds(index(), "certificates.example.io"))[0]).toBe("example.io/v2/certificates");
  });

  it("breaks ties built-in first, then by kind", () => {
    expect(keys(searchKinds(index(), "se"))).toEqual([
      "v1/secrets",
      "v1/services",
      "networking.k8s.io/v1/ingresses",
      "apps/v1/statefulsets",
    ]);
    expect(keys(searchKinds(index(), "s")).slice(0, 4)).toEqual([
      "v1/secrets",
      "v1/services",
      "apps/v1/statefulsets",
      "v1/configmaps",
    ]);
  });

  it("matches groups and substrings", () => {
    expect(keys(searchKinds(index(), "cert-manager"))).toEqual(["cert-manager.io/v1/certificates"]);
    expect(keys(searchKinds(index(), "example"))).toEqual(["example.io/v2/certificates", "example.io/v2/widgets"]);
    expect(keys(searchKinds(index(), "k8s"))).toEqual(["networking.k8s.io/v1/ingresses"]);
    expect(keys(searchKinds(index(), "ploy"))).toEqual(["apps/v1/deployments"]);
  });

  it("returns tie-ordered entries for an empty query and honours limit", () => {
    expect(keys(searchKinds(index(), ""))).toEqual(keys([...index().entries]));
    expect(searchKinds(index(), "", 3)).toHaveLength(3);
    expect(searchKinds(index(), "po", 0)).toEqual([]);
    expect(searchKinds(index(), "zzz-nothing")).toEqual([]);
  });

  it("answers within the UXR-28 budget over 3 000 kinds", () => {
    const resources: ApiResourceInfo[] = [];
    for (let i = 0; i < 3000; i += 1) {
      resources.push({
        group: `team${i % 60}.example.com`,
        version: "v1",
        resource: `widget${i}s`,
        kind: `Widget${i}`,
        singular: `widget${i}`,
        namespaced: i % 2 === 0,
        verbs: ["get", "list"],
        shortNames: [`w${i}`],
        categories: [],
        preferred: true,
      });
    }
    const big = buildKindIndex({ ...MOCK_DISCOVERY, resources: [...MOCK_DISCOVERY.resources, ...resources] });
    expect(big.entries.length).toBeGreaterThanOrEqual(3000);
    searchKinds(big, "warmup");
    let worst = 0;
    for (const q of ["po", "w2999", "widget15", "team7", "example.com", "dget", "certificate", "zzz", ""]) {
      const t0 = performance.now();
      const out = searchKinds(big, q);
      worst = Math.max(worst, performance.now() - t0);
      expect(out.length).toBeLessThanOrEqual(KIND_SEARCH_LIMIT);
    }
    expect(keys(searchKinds(big, "w2999"))[0]).toBe("team59.example.com/v1/widget2999s");
    expect(worst).toBeLessThan(50);
  });
});

describe("resolveResource", () => {
  it("resolves plural, singular, kind and short names (case-insensitive)", () => {
    for (const token of ["po", "pods", "pod", "Pod", " PODS "]) {
      expect(keys(resolveResource(index(), token)), token).toEqual(["v1/pods"]);
    }
    expect(keys(resolveResource(index(), "deploy"))).toEqual(["apps/v1/deployments"]);
  });

  it("returns every group for an ambiguous name", () => {
    expect(keys(resolveResource(index(), "certificates"))).toEqual([
      "cert-manager.io/v1/certificates",
      "example.io/v2/certificates",
    ]);
    expect(keys(resolveResource(index(), "Certificate"))).toHaveLength(2);
  });

  it("supports name.group, name.version.group and gvr keys", () => {
    expect(keys(resolveResource(index(), "certificates.cert-manager.io"))).toEqual(["cert-manager.io/v1/certificates"]);
    expect(keys(resolveResource(index(), "deployments.apps"))).toEqual(["apps/v1/deployments"]);
    expect(keys(resolveResource(index(), "certificates.v1.example.io"))).toEqual(["example.io/v1/certificates"]);
    expect(keys(resolveResource(index(), "certificates.v2.example.io"))).toEqual(["example.io/v2/certificates"]);
    expect(keys(resolveResource(index(), "apps/v1/deployments"))).toEqual(["apps/v1/deployments"]);
    expect(keys(resolveResource(index(), "example.io/v1/certificates"))).toEqual(["example.io/v1/certificates"]);
  });

  it("never resolves unknown or non-listable resources", () => {
    for (const token of ["", "nope", "bindings", "v1/bindings", "pods.nope.io", "certificates.v9.example.io"]) {
      expect(resolveResource(index(), token), token).toEqual([]);
    }
  });
});
