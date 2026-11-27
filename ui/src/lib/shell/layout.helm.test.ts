/**
 * CS-53 (G1 fix round 1, item 4) acceptance — a pinned Helm tab is NOT
 * persisted: the Rust layout `Kind` is a closed set that would drop it
 * silently, so the UI projection skips `helm` explicitly (design.md §1b).
 * Planner-owned, READ-ONLY for implementers.
 *
 * Fails today: "helm" is not an ActivityKind, so the helm tab never exists
 * (the precondition assertions). Once the kind exists but the skip is
 * missing, the wire assertions fail (the helm tab would be in the wire).
 */
import { describe, expect, it } from "vitest";
import { snapshotContextLayout, snapshotLayout } from "./layout";
import { initialShellState, shellReducer, tabsOf, type OpenRequest, type ShellState } from "./shellStore";

const CLUSTER = "kiri-dev";

function sample(): ShellState {
  let s = initialShellState();
  s = shellReducer(s, {
    type: "open",
    request: { kind: "resources", clusterId: CLUSTER, namespace: "*", target: "apps/v1/deployments", pinned: true },
  });
  s = shellReducer(s, {
    type: "open",
    request: { kind: "helm", clusterId: CLUSTER, namespace: "shop", target: "", pinned: true } as unknown as OpenRequest,
  });
  return s;
}

describe("pinned Helm tab and layout persistence", () => {
  it("the pinned helm tab exists in the shell (precondition)", () => {
    expect(tabsOf(sample(), "main").map((a) => a.kind)).toEqual(["resources", "helm"]);
  });

  it("snapshotContextLayout skips helm and keeps the other pinned tabs", () => {
    const s = sample();
    expect(tabsOf(s, "main").some((a) => (a.kind as string) === "helm")).toBe(true);
    const wire = snapshotContextLayout(s, CLUSTER);
    expect(wire.tabs.map((t) => t.kind)).toEqual(["resources"]);
  });

  it("snapshotLayout (legacy projection) skips helm too", () => {
    const s = sample();
    expect(tabsOf(s, "main").some((a) => (a.kind as string) === "helm")).toBe(true);
    expect(snapshotLayout(s).pinned.map((t) => t.kind)).toEqual(["resources"]);
  });
});
