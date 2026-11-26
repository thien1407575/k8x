/**
 * cs-45 [red] acceptance — the row ⋯ trigger is always visible and >= 24 px
 * (critique §3 "⋯ chỉ hiện khi hover"; §2 P1 #1). The `table.rowMenuHover` setting
 * keeps its two values, but "hover" now means "dimmed until hover/focus/selected",
 * never `opacity-0`. Planner-owned, READ-ONLY for implementers.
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
  return (screen.getByTestId("row-menu-trigger").getAttribute("class") ?? "").split(/\s+/);
}

describe("RowMenuButton trigger (cs-45)", () => {
  it.each(["hover", "always"] as const)("hover=%s: never opacity-0, always >= 24 px", (hover) => {
    const t = mount(hover);
    expect(t).not.toContain("opacity-0");
    expect(t).toEqual(expect.arrayContaining(["min-h-hit", "min-w-hit"]));
  });

  it("hover mode is dimmed (opacity-60) and restores on row hover / focus", () => {
    const t = mount("hover");
    expect(t).toContain("opacity-60");
    expect(t).toContain("group-hover:opacity-100");
    expect(t).toContain("focus-visible:opacity-100");
    expect(t).toContain("focus-visible:ring-2");
  });

  it("always mode is full strength", () => {
    expect(mount("always")).not.toContain("opacity-60");
  });
});
