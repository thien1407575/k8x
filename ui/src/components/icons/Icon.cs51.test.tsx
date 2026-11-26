/**
 * CS-51 (51-1) acceptance - two new internal icons (DECISIONS #36, #57):
 * `pin` (context pin) and `no-desktop` (no native shell in the browser demo).
 * `lock` already exists. Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import Icon, { ICON_NAMES, type IconName } from "./Icon";

describe("CS-51 icons", () => {
  it.each(["pin", "no-desktop"])("`%s` is a registered icon", (name) => {
    expect(ICON_NAMES as readonly string[]).toContain(name);
  });

  it.each(["pin", "no-desktop"])("`%s` renders one decorative svg that follows currentColor", (name) => {
    const { container } = render(<Icon name={name as IconName} />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("data-icon")).toBe(name);
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(svg?.querySelectorAll("*").length).toBeGreaterThan(0);
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}|rgb\(/);
  });

  it("guard: `lock` still exists (reused for the blocked state)", () => {
    expect(ICON_NAMES as readonly string[]).toContain("lock");
  });
});
