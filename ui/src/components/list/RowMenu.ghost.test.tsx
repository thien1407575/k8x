/**
 * cs-ui-q3 [red] slice q3-3 acceptance: the row trigger is a ghost icon button
 * that is reachable by keyboard and restores on hover, row focus and selection
 * (principle 4). The REST-state opacity (today opacity-60, cs-45) is a
 * spec-owner ruling (proposal.md R-1) and is deliberately not asserted here.
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RowMenuButton, type RowMenuConfig } from "./RowMenu";
import type { RowAccess } from "../../lib/mutation/rowAccess";

const access: RowAccess = { get: async () => "allowed", clear: () => undefined };
const target = { group: "", version: "v1", resource: "pods", namespace: "checkout", name: "web-1" };

function mount(hover: "hover" | "always") {
  const config = { clusterId: "c1", access, hover, onAction: vi.fn() } as unknown as RowMenuConfig;
  render(<RowMenuButton config={config} target={target} onOpen={() => undefined} />);
  const el = screen.getByTestId("row-menu-trigger");
  return { el, cls: (el.getAttribute("class") ?? "").split(/\s+/) };
}

describe("RowMenuButton ghost (q3-3)", () => {
  it.each(["hover", "always"] as const)("hover=%s: no box at rest, 24 px target kept", (hover) => {
    const { cls } = mount(hover);
    expect(cls).not.toContain("border");
    expect(cls).not.toContain("border-border");
    expect(cls).not.toContain("bg-panel");
    expect(cls).toEqual(expect.arrayContaining(["min-h-hit", "min-w-hit"]));
  });

  it("hover mode restores on hover, row focus-within, focus-visible and a selected row", () => {
    const { cls } = mount("hover");
    expect(cls).toEqual(
      expect.arrayContaining([
        "group-hover:opacity-100",
        "group-focus-within:opacity-100",
        "group-aria-selected:opacity-100",
        "focus-visible:opacity-100",
        "focus-visible:ring-2",
      ]),
    );
  });

  it("stays keyboard reachable and never display:none (a11y)", () => {
    const { el, cls } = mount("hover");
    expect(el.getAttribute("tabindex")).not.toBe("-1");
    expect(cls).not.toContain("hidden");
    expect(cls).not.toContain("invisible");
    expect(cls).not.toContain("sr-only");
  });
});
