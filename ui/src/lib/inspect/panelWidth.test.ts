/** CS-34-1a [red] — inspector width clamp (design.md §34-1a). */
import { describe, expect, it } from "vitest";
import {
  INSPECTOR_WIDTH_DEFAULT,
  INSPECTOR_WIDTH_MAX,
  INSPECTOR_WIDTH_MIN,
  INSPECTOR_WIDTH_STEP,
  clampInspectorWidth,
} from "./panelWidth";

describe("clampInspectorWidth", () => {
  it("keeps the frozen bounds", () => {
    expect([INSPECTOR_WIDTH_MIN, INSPECTOR_WIDTH_MAX, INSPECTOR_WIDTH_DEFAULT, INSPECTOR_WIDTH_STEP]).toEqual([
      320, 640, 400, 16,
    ]);
  });

  it.each([
    [400, 400],
    [320, 320],
    [640, 640],
    [100, 320],
    [319, 320],
    [641, 640],
    [5000, 640],
    [-1, 320],
    [400.4, 400],
    [400.6, 401],
  ])("%d -> %d", (px, want) => {
    expect(clampInspectorWidth(px)).toBe(want);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])("non-finite %d -> default", (px) => {
    expect(clampInspectorWidth(px)).toBe(400);
  });
});
