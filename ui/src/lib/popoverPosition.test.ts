/**
 * CS-49 [red] — `placePopover` (openspec/changes/cs-49-dialogs-interactions/design.md §4.1).
 * Pure viewport maths for a fixed-position popover: never clipped, never off-screen.
 * Fails today: `./popoverPosition` does not exist.
 */
import { describe, expect, it } from "vitest";
import { placePopover } from "./popoverPosition";

const VIEW = { width: 1000, height: 800 };
const SIZE = { width: 320, height: 200 };
const rect = (left: number, top: number) => ({ left, top, right: left + 20, bottom: top + 20 });

describe("placePopover", () => {
  it("opens below the anchor, left-aligned, 4 px gap", () => {
    expect(placePopover(rect(100, 100), SIZE, VIEW)).toEqual({ left: 100, top: 124, placement: "below", maxHeight: 668 });
  });

  it("clamps to the right edge (8 px margin)", () => {
    expect(placePopover(rect(900, 100), SIZE, VIEW).left).toBe(1000 - 320 - 8);
  });

  it("clamps to the left edge", () => {
    expect(placePopover(rect(-50, 100), SIZE, VIEW).left).toBe(8);
  });

  it("flips above when there is no room below but room above", () => {
    const p = placePopover(rect(100, 700), SIZE, VIEW);
    expect(p.placement).toBe("above");
    expect(p.top).toBe(700 - 4 - 200);
  });

  it("taller than the viewport: pinned to the top margin with a maxHeight", () => {
    const p = placePopover(rect(100, 400), { width: 320, height: 900 }, VIEW);
    expect(p.top).toBe(8);
    expect(p.maxHeight).toBe(800 - 16);
  });

  it("a popover wider than the viewport still starts at the margin", () => {
    expect(placePopover(rect(10, 10), { width: 2000, height: 100 }, VIEW).left).toBe(8);
  });
});
