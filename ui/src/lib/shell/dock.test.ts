/**
 * CS-26-6 acceptance - pure dock model (design.md R-26-9, feature.md F4).
 * Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { DOCK_LEAVE_DELAY_MS, DOCK_PEEK_DELAY_MS, dockMode, shouldAutoHide, type DockId, type DockMode } from "./dock";

describe("dockMode (R-26-9)", () => {
  it("pinned and shown is docked", () => {
    expect<DockMode>(dockMode(true, false)).toBe("docked");
  });

  it("pinned and hidden is hidden (collapsed to a rail)", () => {
    expect<DockMode>(dockMode(true, true)).toBe("hidden");
  });

  it("unpinned is auto, whatever the hidden flag says", () => {
    expect<DockMode>(dockMode(false, false)).toBe("auto");
    expect<DockMode>(dockMode(false, true)).toBe("auto");
  });

  it("covers the whole 2x2 table with exactly three distinct modes", () => {
    const modes = new Set([dockMode(true, false), dockMode(true, true), dockMode(false, false), dockMode(false, true)]);
    expect([...modes].sort()).toEqual(["auto", "docked", "hidden"]);
  });
});

describe("timings and auto-hide guard (feature.md F4)", () => {
  it("peek delay 150 ms, leave delay 400 ms", () => {
    expect(DOCK_PEEK_DELAY_MS).toBe(150);
    expect(DOCK_LEAVE_DELAY_MS).toBe(400);
    expect(DOCK_LEAVE_DELAY_MS).toBeGreaterThan(DOCK_PEEK_DELAY_MS);
  });

  it("never auto-hides while focus is inside the panel", () => {
    expect(shouldAutoHide(true)).toBe(false);
  });

  it("auto-hides when focus is outside the panel", () => {
    expect(shouldAutoHide(false)).toBe(true);
  });

  it("DockId is the three panels", () => {
    const ids: DockId[] = ["left", "bottom", "right"];
    expect(ids).toHaveLength(3);
  });
});
