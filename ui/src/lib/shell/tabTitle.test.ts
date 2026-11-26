/**
 * CS-26-1 acceptance - two-line tab title model (small kind above, main name).
 * Colour = the sidebar group of the kind (R-26-1); label = kind short name
 * (R-26-2). Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { tabTitleParts } from "./tabTitle";
import { activityTitle, type Activity } from "./activity";
import { NEUTRAL_COLOR_VAR, kindMetaOfGvr } from "../nav/kindMeta";

function act(over: Partial<Activity> = {}): Activity {
  return {
    id: "a-1",
    kind: "workloads",
    clusterId: "kind-k8x-test",
    namespace: "checkout",
    target: "v1/pods",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

describe("tabTitleParts", () => {
  it("pods list: kind `pod`, main = namespace, workloads colour", () => {
    expect(tabTitleParts(act())).toEqual({
      kindShort: "pod",
      name: "checkout",
      colorVar: "--color-group-workloads",
    });
    expect(tabTitleParts(act({ namespace: "*" })).name).toBe("all namespaces");
  });

  it("resource list tab: short kind from the gvr, main = namespace", () => {
    const parts = tabTitleParts(act({ kind: "resources", target: "apps/v1/deployments" }));
    expect(parts.kindShort).toBe("deploy");
    expect(parts.name).toBe("checkout");
    expect(parts.colorVar).toBe(kindMetaOfGvr("apps/v1/deployments").colorVar);
  });

  it("pod inspector: kind `pod`, main = pod name", () => {
    const parts = tabTitleParts(act({ kind: "inspector", zone: "right", target: "pod/api-7d9f" }));
    expect(parts).toEqual({ kindShort: "pod", name: "api-7d9f", colorVar: kindMetaOfGvr("v1/pods").colorVar });
  });

  it("object inspector: kind from the gvr, main = object name (names may contain ':')", () => {
    const parts = tabTitleParts(
      act({ kind: "inspector", zone: "right", target: "obj/rbac.authorization.k8s.io/v1/clusterroles@system:node" }),
    );
    expect(parts.kindShort).toBe("crole");
    expect(parts.name).toBe("system:node");
    expect(parts.colorVar).toBe("--color-group-access");
  });

  it("custom resource inspector uses the truncated plural and the custom group colour", () => {
    const parts = tabTitleParts(
      act({ kind: "inspector", zone: "right", target: "obj/cert-manager.io/v1/certificates@web-tls" }),
    );
    expect(parts.kindShort).toBe("certifi…");
    expect(parts.name).toBe("web-tls");
    expect(parts.colorVar).toBe("--color-group-custom");
  });

  it("logs tab of a pod: kind `logs`, main = pod name without the `pod/` prefix, workloads colour", () => {
    expect(tabTitleParts(act({ kind: "logs", zone: "bottom", target: "pod/api-1" }))).toEqual({
      kindShort: "logs",
      name: "api-1",
      colorVar: kindMetaOfGvr("v1/pods").colorVar,
    });
    expect(kindMetaOfGvr("v1/pods").colorVar).toBe("--color-group-workloads");
  });

  it("terminal and settings tabs are neutral and always have a non-empty name", () => {
    const term = tabTitleParts(act({ kind: "terminal", zone: "bottom", target: "" }));
    expect(term.kindShort).toBe("term");
    // Integrity-ack I-3 (Opus G1, cs-51): a terminal with no target is named by its namespace.
    expect(term.name).toBe("checkout");
    expect(term.colorVar).toBe(NEUTRAL_COLOR_VAR);
    const settings = tabTitleParts(act({ kind: "settings", target: "" }));
    expect(settings.kindShort).toBe("app");
    expect(settings.name).toBe("Settings");
    expect(settings.colorVar).toBe(NEUTRAL_COLOR_VAR);
  });

  it("an unparseable resources target never throws and stays neutral", () => {
    const parts = tabTitleParts(act({ kind: "resources", target: "???" }));
    expect(parts.colorVar).toBe(NEUTRAL_COLOR_VAR);
    expect(parts.name).not.toBe("");
  });

  it("does not change the single-line activityTitle", () => {
    expect(activityTitle(act())).toBe("Pods · checkout");
  });
});
