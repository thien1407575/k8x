/**
 * CS-11-2 implementer tests — PortForwardBadge (ui-ux.md §2.6/§3/§6,
 * design-review R4): the statusbar badge is HIDDEN at count 0 and shows
 * `Forwards <n>` with `aria-label = activeForwardsLabel(n)` at n ≥ 1.
 * R4 explicitly asks for this test — do not rely on App.icons.test.tsx.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PortForwardBadge from "./PortForwardBadge";

function mount(count: number, expanded = false) {
  const onClick = vi.fn();
  const view = render(<PortForwardBadge count={count} expanded={expanded} onClick={onClick} />);
  return { ...view, onClick };
}

describe("PortForwardBadge", () => {
  it("renders nothing at count 0 (R4)", () => {
    mount(0);
    expect(screen.queryByTestId("port-forward-badge")).toBeNull();
  });

  it("shows Forwards 1 with the singular accessible label at count 1 (R4)", () => {
    mount(1);
    const badge = screen.getByTestId("port-forward-badge");
    expect(badge.tagName).toBe("BUTTON");
    expect(badge.getAttribute("aria-label")).toBe("1 active port forward");
    expect(badge.textContent).toContain("Forwards");
    expect(badge.textContent).toContain("1");
  });

  it("uses the plural accessible label at count 3", () => {
    mount(3);
    const badge = screen.getByTestId("port-forward-badge");
    expect(badge.getAttribute("aria-label")).toBe("3 active port forwards");
    expect(badge.textContent).toContain("3");
  });

  it("is a toggle button: aria-expanded + onClick", () => {
    const { onClick } = mount(2, true);
    const badge = screen.getByTestId("port-forward-badge");
    expect(badge.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(badge);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("reports aria-expanded=false while the list is closed", () => {
    mount(2, false);
    expect(screen.getByTestId("port-forward-badge").getAttribute("aria-expanded")).toBe("false");
  });
});
