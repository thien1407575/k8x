/**
 * CS-44 (44-3) acceptance — tabs show the full kind name, never an abbreviation.
 * Planner-owned, READ-ONLY for implementers. RED until 44-3 (`tabKindLabel` is not exported yet).
 * `tabTitleParts` stays unchanged (tabTitle.test.ts uses whole-object toEqual).
 */
import { describe, expect, it } from "vitest";
import * as tabTitle from "./tabTitle";
import { tabTitleParts } from "./tabTitle";
import type { Activity } from "./activity";

const label = (a: Activity): string => {
  const fn = (tabTitle as Record<string, unknown>).tabKindLabel;
  if (typeof fn !== "function") throw new Error("tabKindLabel is not exported from lib/shell/tabTitle.ts");
  return (fn as (x: Activity) => string)(a);
};

function act(over: Partial<Activity> = {}): Activity {
  return {
    id: "a-1",
    kind: "resources",
    clusterId: "kind-k8x-test",
    namespace: "checkout",
    target: "apps/v1/deployments",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

describe("tabKindLabel", () => {
  it("resource tabs: the full sidebar name for every abbreviated kind", () => {
    const cases: [string, string][] = [
      ["apps/v1/daemonsets", "DaemonSets"],
      ["apps/v1/statefulsets", "StatefulSets"],
      ["v1/configmaps", "ConfigMaps"],
      ["v1/persistentvolumeclaims", "PersistentVolumeClaims"],
      ["v1/serviceaccounts", "ServiceAccounts"],
      ["rbac.authorization.k8s.io/v1/rolebindings", "RoleBindings"],
      ["rbac.authorization.k8s.io/v1/clusterrolebindings", "ClusterRoleBindings"],
      ["apps/v1/deployments", "Deployments"],
    ];
    for (const [target, expected] of cases) expect(label(act({ target }))).toBe(expected);
  });

  it("pods list and pod inspector tabs say Pods", () => {
    expect(label(act({ kind: "workloads", target: "v1/pods" }))).toBe("Pods");
    expect(label(act({ kind: "inspector", zone: "right", target: "pod/api-1" }))).toBe("Pods");
  });

  it("object inspector tab uses the full name of its kind", () => {
    expect(label(act({ kind: "inspector", zone: "right", target: "obj/apps/v1/statefulsets@db-0" }))).toBe("StatefulSets");
  });

  it("tool tabs keep their full label; unparseable target stays readable", () => {
    expect(label(act({ kind: "logs", zone: "bottom", target: "pod/api-1" }))).toBe("Logs");
    expect(label(act({ kind: "terminal", zone: "bottom", target: "" }))).toBe("Terminal");
    expect(label(act({ kind: "settings", target: "" }))).toBe("Settings");
    expect(label(act({ target: "???" }))).toBe("Resources");
  });

  it("guard: tabTitleParts is unchanged (still the short name)", () => {
    expect(tabTitleParts(act({ target: "apps/v1/daemonsets" })).kindShort).toBe("ds");
  });
});
