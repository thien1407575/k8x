/**
 * cs-ui-q3 [red] slice q3-5 acceptance: the titlebar context picker is a quiet
 * control (principle 4: fewer borders). It stays a NATIVE <select> (keyboard
 * semantics, UXR-3), loses the resting border and panel fill, gains a hover
 * fill and a visible keyboard focus ring, and keeps the 24px hit target.
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ContextPicker from "./ContextPicker";

const toks = (el: HTMLElement) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

describe("ContextPicker ghost (q3-5)", () => {
  it("native select, no resting border or panel fill, hover fill, focus ring, 24px target", () => {
    render(<ContextPicker contexts={[{ name: "a", current: true } as never]} value="a" onChange={vi.fn()} />);
    const el = screen.getByTestId("context-picker");
    expect(el.tagName).toBe("SELECT");
    const t = toks(el);
    expect(t).not.toContain("border");
    expect(t).not.toContain("border-border");
    expect(t).not.toContain("bg-panel");
    expect(t).toContain("hover:bg-panel");
    expect(t).toContain("focus-visible:ring-2");
    expect(t).toContain("min-h-hit");
  });
});
