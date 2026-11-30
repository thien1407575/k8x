/**
 * cs-ui-q3 [red] slice q3-3 acceptance: ghost icon buttons (principle 4: fewer
 * borders, secondary actions without boxes). The frozen constants
 * ICON_BUTTON_BASE / ICON_BUTTON_ICON_ONLY / ... and the default look are NOT
 * touched (IconButton.test.tsx and IconButton.hit.test.tsx stay green).
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ICON_BUTTON_BASE, ICON_BUTTON_GHOST, ICON_BUTTON_ICON_ONLY, IconButton } from "./IconButton";

const tokens = (s: string) => s.split(/\s+/).filter(Boolean);

describe("ICON_BUTTON_GHOST token set", () => {
  const t = tokens(ICON_BUTTON_GHOST);
  it("has no border and no panel fill at rest", () => {
    expect(t.filter((x) => /^border(-|$)/.test(x) && !x.startsWith("hover:") && !x.startsWith("focus"))).toEqual([]);
    expect(t).not.toContain("bg-panel");
  });
  it("is a distinct set from the boxed base", () => {
    expect(ICON_BUTTON_GHOST).not.toBe(ICON_BUTTON_BASE);
  });
  it("keeps hover feedback, the focus ring, the disabled state and a rounded shape", () => {
    expect(t).toEqual(expect.arrayContaining(["hover:bg-panel", "hover:text-fg", "focus-visible:ring-2", "focus-visible:ring-accent", "rounded"]));
    expect(t.some((x) => x.startsWith("disabled:"))).toBe(true);
  });
});

describe("IconButton variant", () => {
  it('variant="ghost" renders the ghost set and the >= 24 px hit target', () => {
    render(<IconButton icon="refresh" label="Refresh" variant="ghost" />);
    const c = tokens(screen.getByRole("button", { name: "Refresh" }).getAttribute("class") ?? "");
    expect(c).not.toContain("border-border");
    expect(c).not.toContain("bg-panel");
    expect(c).toEqual(expect.arrayContaining(["min-h-hit", "min-w-hit"]));
    for (const g of tokens(ICON_BUTTON_ICON_ONLY)) expect(c).toContain(g);
  });
  it("the default variant is unchanged (boxed)", () => {
    render(<IconButton icon="refresh" label="Refresh" />);
    const c = tokens(screen.getByRole("button", { name: "Refresh" }).getAttribute("class") ?? "");
    for (const b of tokens(ICON_BUTTON_BASE)) expect(c).toContain(b);
  });
});
