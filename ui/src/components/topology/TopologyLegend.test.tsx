/**
 * CS-33 slice 33-3b acceptance - `components/topology/TopologyLegend.tsx` (ui-ux.md sections 2/6:
 * health is shape + label, never colour alone). Planner-owned - READ-ONLY for implementers.
 *
 * Contract: `export default function TopologyLegend(): JSX.Element` - root `data-testid="topology-legend"`;
 * one `topo-legend-<health>` item per health (ok|warn|bad|unknown) holding a `[data-shape]` glyph
 * (same shapes as `healthShape`) and the `healthLabel` text; edge kinds routes|selects|owns listed
 * as text in `topo-legend-edges`.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import TopologyLegend from "./TopologyLegend";
import legendSource from "./TopologyLegend.tsx?raw";

describe("TopologyLegend", () => {
  it("lists four health states with distinct shape and text", () => {
    render(<TopologyLegend />);
    const want: Record<string, [string, string]> = {
      ok: ["circle", "ok"],
      warn: ["triangle", "warning"],
      bad: ["square", "bad"],
      unknown: ["diamond", "unknown"],
    };
    for (const [h, [shape, label]] of Object.entries(want)) {
      const item = screen.getByTestId(`topo-legend-${h}`);
      expect(item.querySelector("[data-shape]")?.getAttribute("data-shape")).toBe(shape);
      expect(item.textContent).toContain(label);
    }
  });

  it("explains the edge kinds in words", () => {
    render(<TopologyLegend />);
    const t = screen.getByTestId("topo-legend-edges").textContent ?? "";
    for (const k of ["routes", "selects", "owns"]) expect(t).toContain(k);
  });

  it("source: tokens only (no hex / rgb literals), no Storage, no HTML injection", () => {
    expect(legendSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(legendSource).not.toMatch(/\brgba?\(/);
    expect(legendSource).not.toContain("localStorage");
    expect(legendSource).not.toContain("dangerouslySetInnerHTML");
  });
});
