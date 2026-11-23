/**
 * CS-26-1 acceptance - kind metadata (group colour + short label).
 * openspec/changes/cs-26-kind-colors/design.md R-26-1/R-26-2. Maintainer
 * 2026-11-18: "chỉ chia 7 màu cho 7 loại tab giống như trên menu resource" -
 * 7 colours = the 7 sidebar groups; the tab still shows the kind short name.
 * Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { NEUTRAL_COLOR_VAR, SHORT_KIND_MAX, groupColorVar, kindMetaOfGvr, shortenKind, toolKindMeta } from "./kindMeta";
import { NAV_GROUP_IDS, NAV_GROUP_LABELS, buildNavTree, navGroupOf, type NavGroupId, type NavItem } from "./tree";
import { ACTIVITY_KINDS } from "../shell/activity";
import type { KindIndex } from "../discovery/kinds";

const POD = "v1/pods";
const DEPLOY = "apps/v1/deployments";
const SVC = "v1/services";
const CM = "v1/configmaps";
const SECRET = "v1/secrets";

describe("sidebar groups (tree.ts lookup)", () => {
  it("exactly 7 groups, sidebar order, with the sidebar header labels", () => {
    expect([...NAV_GROUP_IDS]).toEqual(["cluster", "workloads", "config", "network", "storage", "access", "custom"]);
    expect(NAV_GROUP_LABELS).toEqual({
      cluster: "Cluster",
      workloads: "Workloads",
      config: "Config",
      network: "Network",
      storage: "Storage",
      access: "Access Control",
      custom: "Custom Resources",
    });
  });

  it.each([
    ["", "nodes", "cluster"],
    ["", "namespaces", "cluster"],
    ["", "events", "cluster"],
    ["", "pods", "workloads"],
    ["apps", "deployments", "workloads"],
    ["apps", "replicasets", "workloads"],
    ["batch", "cronjobs", "workloads"],
    ["", "configmaps", "config"],
    ["", "secrets", "config"],
    ["autoscaling", "horizontalpodautoscalers", "config"],
    ["admissionregistration.k8s.io", "validatingwebhookconfigurations", "config"],
    ["", "services", "network"],
    ["discovery.k8s.io", "endpointslices", "network"],
    ["networking.k8s.io", "ingresses", "network"],
    ["", "persistentvolumeclaims", "storage"],
    ["storage.k8s.io", "storageclasses", "storage"],
    ["", "serviceaccounts", "access"],
    ["rbac.authorization.k8s.io", "clusterroles", "access"],
    ["apiextensions.k8s.io", "customresourcedefinitions", "custom"],
    ["cert-manager.io", "certificates", "custom"],
    ["gateway.networking.k8s.io", "httproutes", "custom"],
  ] as const)("navGroupOf(%j, %j) = %s", (group, resource, id) => {
    expect(navGroupOf(group, resource)).toBe(id);
  });

  it("dotless built-in groups outside the table are neutral (null)", () => {
    expect(navGroupOf("", "replicationcontrollers")).toBeNull();
    expect(navGroupOf("", "podtemplates")).toBeNull();
    expect(navGroupOf("apps", "controllerrevisions")).toBeNull();
  });

  it("every item buildNavTree puts in group G is coloured G (one table, no copy)", () => {
    const entry = (group: string, version: string, resource: string, builtIn = true) => ({
      key: group === "" ? `${version}/${resource}` : `${group}/${version}/${resource}`,
      label: resource,
      builtIn,
      info: { group, version, resource, kind: resource, namespaced: true, verbs: ["list"] },
    });
    const entries = [
      entry("", "v1", "nodes"),
      entry("", "v1", "pods"),
      entry("apps", "v1", "deployments"),
      entry("", "v1", "secrets"),
      entry("", "v1", "services"),
      entry("", "v1", "persistentvolumes"),
      entry("rbac.authorization.k8s.io", "v1", "roles"),
      entry("apiextensions.k8s.io", "v1", "customresourcedefinitions"),
      entry("cert-manager.io", "v1", "issuers", false),
    ];
    const index = { entries, byKey: new Map(entries.map((e) => [e.key, e])) } as unknown as KindIndex;
    const check = (id: NavGroupId, items: readonly NavItem[]) => {
      for (const item of items) {
        const gvr = item.target.type === "pods" ? POD : item.target.gvr;
        expect(kindMetaOfGvr(gvr).group, gvr).toBe(id);
      }
    };
    const tree = buildNavTree(index);
    expect(tree.map((g) => g.id)).toEqual(["cluster", "workloads", "config", "network", "storage", "access", "custom"]);
    for (const g of tree) {
      const id = g.id as NavGroupId;
      check(id, g.items);
      for (const sub of g.groups) check(id, sub.items);
    }
  });
});

describe("kindMetaOfGvr - colour", () => {
  it("colour = the group token; deterministic", () => {
    for (const id of NAV_GROUP_IDS) expect(groupColorVar(id)).toBe(`--color-group-${id}`);
    for (const gvr of [POD, DEPLOY, SVC, CM, SECRET, "cert-manager.io/v1/certificates"]) {
      const a = kindMetaOfGvr(gvr);
      expect(kindMetaOfGvr(gvr)).toEqual(a);
      expect(a.group, gvr).not.toBeNull();
      expect(a.colorVar).toBe(`--color-group-${a.group}`);
    }
  });

  it("kinds of one group share a colour; different groups differ", () => {
    expect(kindMetaOfGvr(POD).colorVar).toBe(kindMetaOfGvr(DEPLOY).colorVar);
    expect(kindMetaOfGvr(CM).colorVar).toBe(kindMetaOfGvr(SECRET).colorVar);
    expect(kindMetaOfGvr(DEPLOY).colorVar).not.toBe(kindMetaOfGvr(SVC).colorVar);
    expect(kindMetaOfGvr(SVC).colorVar).not.toBe(kindMetaOfGvr(CM).colorVar);
    expect(kindMetaOfGvr("cert-manager.io/v1/certificates").group).toBe("custom");
    expect(kindMetaOfGvr("cert-manager.io/v1/issuers").group).toBe("custom");
    expect(kindMetaOfGvr("apiextensions.k8s.io/v1/customresourcedefinitions").group).toBe("custom");
  });

  it("a version bump does not change a built-in kind's group", () => {
    expect(kindMetaOfGvr("apps/v2/deployments").group).toBe("workloads");
    expect(kindMetaOfGvr("autoscaling/v2/horizontalpodautoscalers").group).toBe("config");
  });

  it("unparseable input and dotless built-ins outside the table are neutral, never throw", () => {
    for (const gvr of ["???", "", "a/b/c/d", "v1/replicationcontrollers"]) {
      const meta = kindMetaOfGvr(gvr);
      expect(meta.group, gvr).toBeNull();
      expect(meta.colorVar, gvr).toBe(NEUTRAL_COLOR_VAR);
    }
    expect(NEUTRAL_COLOR_VAR).toBe("--color-group-neutral");
  });

  it("tool tabs are neutral", () => {
    for (const kind of ACTIVITY_KINDS) {
      const meta = toolKindMeta(kind);
      expect(meta.group, kind).toBeNull();
      expect(meta.colorVar, kind).toBe(NEUTRAL_COLOR_VAR);
    }
  });
});

describe("kindMetaOfGvr - short label (R-26-2: still the kind)", () => {
  it.each([
    [POD, "pod"],
    [DEPLOY, "deploy"],
    ["apps/v1/daemonsets", "ds"],
    ["apps/v1/statefulsets", "sts"],
    [SVC, "svc"],
    [CM, "cm"],
    [SECRET, "sec"],
    ["v1/persistentvolumeclaims", "pvc"],
    ["networking.k8s.io/v1/ingresses", "ing"],
    ["v1/namespaces", "ns"],
    ["rbac.authorization.k8s.io/v1/clusterroles", "crole"],
  ])("%s -> %s", (gvr, short) => {
    expect(kindMetaOfGvr(gvr).short).toBe(short);
  });

  it("a custom resource without a table entry is the truncated plural", () => {
    // `certificates` is 12 chars: first 7 + ellipsis = 8 (SHORT_KIND_MAX)
    expect(kindMetaOfGvr("cert-manager.io/v1/certificates").short).toBe("certifi…");
  });

  it("every short label is lowercase text <= SHORT_KIND_MAX chars", () => {
    for (const gvr of [POD, DEPLOY, SVC, "apps/v1/statefulsets", "x.example.com/v1/verylongresourcenames"]) {
      const { short } = kindMetaOfGvr(gvr);
      expect(short.length).toBeGreaterThan(0);
      expect(short.length).toBeLessThanOrEqual(SHORT_KIND_MAX);
      expect(short).toBe(short.toLowerCase());
    }
  });

  it("label is the full plural title", () => {
    expect(kindMetaOfGvr(DEPLOY).label).toBe("Deployments");
    expect(kindMetaOfGvr(SECRET).label).toBe("Secrets");
  });
});

describe("shortenKind", () => {
  it("keeps short text, lowercases, truncates with an ellipsis", () => {
    expect(shortenKind("Job")).toBe("job");
    expect(shortenKind("abcdefgh")).toBe("abcdefgh");
    expect(shortenKind("abcdefghi")).toBe("abcdefg…");
    expect(shortenKind("abcdefghij", 5)).toBe("abcd…");
    expect(shortenKind("")).toBe("");
  });
});
