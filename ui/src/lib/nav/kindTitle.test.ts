/**
 * CS-44 (44-1) acceptance — friendly list title + filter placeholder (design.md sections 3 and 4).
 * Planner-owned, READ-ONLY for implementers. RED until 44-1 (stub throws).
 */
import { describe, expect, it } from "vitest";
import { FILTER_SYNTAX_HINT, filterPlaceholder, kindTitle } from "./kindTitle";

describe("kindTitle", () => {
  it("built-in kinds use the sidebar label, whatever the discovery kind says", () => {
    expect(kindTitle("Deployment", "deployments")).toBe("Deployments");
    expect(kindTitle(null, "daemonsets")).toBe("DaemonSets");
    expect(kindTitle(null, "statefulsets")).toBe("StatefulSets");
    expect(kindTitle(null, "configmaps")).toBe("ConfigMaps");
    expect(kindTitle(null, "persistentvolumeclaims")).toBe("PersistentVolumeClaims");
    expect(kindTitle("ClusterRoleBinding", "clusterrolebindings")).toBe("ClusterRoleBindings");
    expect(kindTitle(null, "pods")).toBe("Pods");
  });

  it("CRD kinds: PascalCase plural of the discovery kind (same style as the built-in labels)", () => {
    expect(kindTitle("Certificate", "certificates")).toBe("Certificates");
    expect(kindTitle("ClusterIssuer", "clusterissuers")).toBe("ClusterIssuers");
    expect(kindTitle("NetworkAttachmentDefinition", "network-attachment-definitions")).toBe("NetworkAttachmentDefinitions");
    expect(kindTitle("BackendPolicy", "backendpolicies")).toBe("BackendPolicies");
    expect(kindTitle("Gateway", "gateways")).toBe("Gateways");
    expect(kindTitle("IngressRoute", "ingressroutes")).toBe("IngressRoutes");
    expect(kindTitle("Mesh", "meshes")).toBe("Meshes");
    expect(kindTitle("Endpoints", "x")).toBe("Endpoints");
  });

  it("no discovery kind: capitalised resource; never throws", () => {
    expect(kindTitle(null, "widgets")).toBe("Widgets");
    expect(kindTitle(undefined, "widgets")).toBe("Widgets");
    expect(kindTitle("", "widgets")).toBe("Widgets");
    expect(kindTitle(null, "")).toBe("");
  });

  it("never returns a raw GVR", () => {
    expect(kindTitle("Deployment", "deployments")).not.toContain("/");
  });
});

describe("filterPlaceholder", () => {
  it("is 'Filter <title lower-case>' (mockup)", () => {
    expect(filterPlaceholder("Deployments")).toBe("Filter deployments");
    expect(filterPlaceholder("Pods")).toBe("Filter pods");
    expect(filterPlaceholder("ClusterIssuers")).toBe("Filter clusterissuers");
  });

  it("the old long kubectl syntax text is kept as the tooltip/hint constant", () => {
    expect(FILTER_SYNTAX_HINT).toContain("regex");
    expect(FILTER_SYNTAX_HINT).toContain("kubectl get pods");
    expect(filterPlaceholder("Pods")).not.toContain("regex");
  });
});
