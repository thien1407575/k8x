/**
 * CS-26-1 acceptance - two-line tab title model (small kind above, main name).
 */
import { describe, expect, it } from "vitest";
import { tabTitleParts } from "./tabTitle";
import { activityTitle, type Activity } from "./activity";
import { kindMetaOfGvr } from "../nav/kindMeta";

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
  it("pods list: kind `pod`, main = namespace, pod colour", () => {
    expect(tabTitleParts(act())).toEqual({
      kindShort: "pod",
      name: "checkout",
      colorVar: kindMetaOfGvr("v1/pods").colorVar,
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
  });

  it("custom resource inspector uses the truncated plural and a custom slot", () => {
    const parts = tabTitleParts(
      act({ kind: "inspector", zone: "right", target: "obj/cert-manager.io/v1/certificates@web-tls" }),
    );
    expect(parts.kindShort).toBe("certifi…");
    expect(parts.name).toBe("web-tls");
    expect(parts.colorVar).toBe(kindMetaOfGvr("cert-manager.io/v1/certificates").colorVar);
  });

  it("logs tab: kind `logs`, main = pod name without the `pod/` prefix, neutral colour", () => {
    expect(tabTitleParts(act({ kind: "logs", zone: "bottom", target: "pod/api-1" }))).toEqual({
      kindShort: "logs",
      name: "api-1",
      colorVar: "--color-kind-tool",
    });
  });

  it("terminal and settings tabs are neutral and always have a non-empty name", () => {
    const term = tabTitleParts(act({ kind: "terminal", zone: "bottom", target: "" }));
    expect(term.kindShort).toBe("term");
    expect(term.name).toBe("Terminal");
    expect(term.colorVar).toBe("--color-kind-tool");
    const settings = tabTitleParts(act({ kind: "settings", target: "" }));
    expect(settings.kindShort).toBe("app");
    expect(settings.name).toBe("Settings");
    expect(settings.colorVar).toBe("--color-kind-tool");
  });

  it("an unparseable resources target never throws and stays neutral", () => {
    const parts = tabTitleParts(act({ kind: "resources", target: "???" }));
    expect(parts.colorVar).toBe("--color-kind-tool");
    expect(parts.name).not.toBe("");
  });

  it("does not change the single-line activityTitle", () => {
    expect(activityTitle(act())).toBe("Pods · checkout");
  });
});
