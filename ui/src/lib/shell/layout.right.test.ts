/**
 * CS-26-4 acceptance - Inspector (right zone) pins are NOT persisted
 * (design.md R-26-6). Planner-owned - READ-ONLY for implementers.
 * Main-zone pinned tabs keep persisting exactly as before (ui-shell D8).
 */
import { describe, expect, it } from "vitest";
import { LAYOUT_VERSION, restoreLayout, snapshotLayout } from "./layout";
import { PODS_TARGET, activeOf, initialShellState, shellReducer, tabsOf, type ShellAction } from "./shellStore";

const run = (...actions: ShellAction[]) => actions.reduce(shellReducer, initialShellState());

const rightEntry = { kind: "inspector", clusterId: "c1", namespace: "ns", target: "pod/p", zone: "right" };
const mainEntry = { kind: "workloads", clusterId: "c1", namespace: "ns", target: PODS_TARGET, zone: "main" };

describe("snapshotLayout - right zone (R-26-6)", () => {
  it("never writes a right-zone entry, pinned or not; main and bottom pins are still written", () => {
    const s = run(
      { type: "open", request: { kind: "workloads", clusterId: "c1", namespace: "ns", target: PODS_TARGET, pinned: true } },
      { type: "open", request: { kind: "inspector", clusterId: "c1", namespace: "ns", target: "pod/p", zone: "right", pinned: true } },
      { type: "open", request: { kind: "inspector", clusterId: "c1", namespace: "ns", target: "pod/q", zone: "right" } },
      { type: "open", request: { kind: "logs", clusterId: "c1", namespace: "ns", target: "pod/p", zone: "bottom", pinned: true } },
    );
    const snap = snapshotLayout(s);
    expect(snap.pinned.map((t) => t.zone)).toEqual(["main", "bottom"]);
    expect(JSON.stringify(snap)).not.toContain("pod/q");
    expect(JSON.stringify(snap)).not.toContain('"inspector"');
  });

  it("still records right-zone visibility", () => {
    const s = run({ type: "toggleZone", zone: "right" });
    expect(snapshotLayout(s).zones.right.visible).toBe(false);
  });
});

describe("restoreLayout - right entries of an older file (R-26-6)", () => {
  const file = (pinned: unknown[]) => ({
    version: LAYOUT_VERSION,
    zones: { main: { visible: true }, bottom: { visible: true }, right: { visible: true } },
    pinned,
  });

  it("ignores every right-zone entry and keeps the valid main entry", () => {
    const s = restoreLayout(file([rightEntry, mainEntry, { ...rightEntry, target: "pod/q" }]));
    expect(tabsOf(s, "right")).toEqual([]);
    expect(s.zones.right.active).toBeNull();
    expect(tabsOf(s, "main").map((a) => a.target)).toEqual([PODS_TARGET]);
    expect(Object.keys(s.activities)).toHaveLength(1);
    expect(s.nextId).toBe(2);
  });

  it("a file with only right entries restores to an empty Inspector (no activities)", () => {
    const s = restoreLayout(file([rightEntry]));
    expect(Object.keys(s.activities)).toHaveLength(0);
    expect(s.zones.right.tabs).toEqual([]);
  });

  it("main pinned tabs still round-trip snapshot -> restore -> snapshot", () => {
    const s = run(
      { type: "open", request: { kind: "workloads", clusterId: "c1", namespace: "ns", target: PODS_TARGET, pinned: true } },
      { type: "open", request: { kind: "resources", clusterId: "c1", namespace: "ns", target: "apps/v1/deployments", pinned: true } },
    );
    const snap = snapshotLayout(s);
    const back = restoreLayout(JSON.parse(JSON.stringify(snap)));
    expect(tabsOf(back, "main").every((a) => a.pinned)).toBe(true);
    expect(activeOf(back, "main")?.target).toBe(PODS_TARGET);
    expect(snapshotLayout(back)).toEqual(snap);
  });
});
