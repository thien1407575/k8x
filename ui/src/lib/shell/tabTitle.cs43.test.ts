/**
 * CS-43 acceptance — a cluster-scoped list tab's label carries no namespace
 * (R-43-4). Planner-owned, READ-ONLY. `tabTitle.test.ts` stays green: without
 * the new optional argument nothing changes. Red today: the second argument is
 * ignored, so a Nodes tab pinned to `checkout` is titled `checkout`.
 */
import { describe, expect, it } from "vitest";
import { tabTitleParts, type TabTitleParts } from "./tabTitle";
import type { Activity } from "./activity";
import { kindMetaOfGvr } from "../nav/kindMeta";

const withScope = tabTitleParts as unknown as (a: Activity, o: { namespaced: boolean }) => TabTitleParts;

function nodes(namespace: string): Activity {
  return {
    id: "a-1",
    kind: "resources",
    clusterId: "kiri-dev",
    namespace,
    target: "v1/nodes",
    zone: "main",
    pinned: false,
    sessionId: null,
  };
}

describe("tabTitleParts namespaced option (CS-43)", () => {
  it("namespaced:false → main line is the kind label, never a namespace", () => {
    const label = kindMetaOfGvr("v1/nodes").label;
    expect(label).not.toBe("");
    expect(withScope(nodes("checkout"), { namespaced: false }).name).toBe(label);
    expect(withScope(nodes("*"), { namespaced: false }).name).toBe(label);
  });

  it("namespaced:true or no option → unchanged (guard, green today)", () => {
    expect(withScope(nodes("checkout"), { namespaced: true }).name).toBe("checkout");
    expect(tabTitleParts(nodes("*")).name).toBe("all namespaces");
  });
});
