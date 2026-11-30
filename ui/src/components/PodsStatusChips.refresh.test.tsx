/**
 * cs-ui-q3 [red] slice q3-4 acceptance: status chips use design tokens only
 * (no hard-coded Tailwind palette, no `dark:` variants: the theme tokens already
 * switch per theme) and keep text + aria-pressed (never colour alone).
 * Planner-owned, READ-ONLY for implementers. PodsStatusChips.test.tsx stays green.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PodsStatusChips from "./PodsStatusChips";
import { STATUS_CHIPS } from "../lib/filter/statusChips";

const counts = Object.fromEntries(STATUS_CHIPS.map((c, i) => [c, i])) as never;

describe("PodsStatusChips tokens (q3-4)", () => {
  it.each([[[]], [[STATUS_CHIPS[0]]]])("no palette colour classes, no dark: variants (active=%j)", (active) => {
    render(<PodsStatusChips active={active as never} counts={counts} onToggle={vi.fn()} />);
    const all = Array.from(screen.getByTestId("pods-status-chips").querySelectorAll("*")).map((e) => e.getAttribute("class") ?? "").join(" ");
    expect(all).not.toMatch(/\b(sky|slate|gray|zinc|blue)-\d{2,3}\b/);
    expect(all).not.toMatch(/(^|\s)dark:/);
  });

  it("an active chip is marked by aria-pressed AND a check icon, not by colour alone", () => {
    render(<PodsStatusChips active={[STATUS_CHIPS[0]]} counts={counts} onToggle={vi.fn()} />);
    const chip = screen.getByTestId(`pods-status-chip-${STATUS_CHIPS[0]}`);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(chip.querySelector("svg")).not.toBeNull();
    expect(chip.getAttribute("class") ?? "").toContain("focus-visible:ring-2");
  });
});
