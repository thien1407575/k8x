/**
 * cs-45 [red] acceptance — Logs and Density must not look alike (critique §2 P1 #2).
 * Today both are stacks of horizontal lines. Logs becomes a document (outline + text
 * lines), Density becomes rows with squeeze arrows (mockup phase4-v1). The test pins
 * "not a pure horizontal-line stack" and "different drawing", not exact path data.
 * Names and order stay frozen (Icon.cs38.test.tsx). Planner-owned, READ-ONLY.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Icon, type IconName } from "./Icon";

const drawing = (name: IconName): string => render(<Icon name={name} />).container.querySelector("svg")?.innerHTML ?? "";
// A pure horizontal stack uses only `M..h..`/`H` subpaths. Anything with v/V/l/L/a/A/c/C/rect/polyline/circle is richer.
const hasNonHorizontal = (html: string): boolean =>
  /<(rect|polyline|polygon|circle|line)\b/.test(html) || /\d\s*[vVlLaAcCqQsStT]\s*-?\d/.test(html);

describe("Logs vs Density icons (cs-45)", () => {
  it("logs is a document, not a stack of horizontal lines", () => {
    expect(hasNonHorizontal(drawing("logs"))).toBe(true);
  });
  it("density is not a stack of horizontal lines either (rows + arrows)", () => {
    expect(hasNonHorizontal(drawing("density"))).toBe(true);
  });
  it("the two drawings differ", () => {
    expect(drawing("logs")).not.toBe(drawing("density"));
  });
});
