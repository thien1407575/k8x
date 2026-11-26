/**
 * CS-49 [red] — the port-forward popover is never clipped or covered
 * (openspec/changes/cs-49-dialogs-interactions/design.md §4.2): it renders in a portal on
 * document.body, position:fixed, above the inspector chrome, anchored to the trigger.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ServicePortPopover from "./ServicePortPopover";

const ports = [{ name: "http", port: 80, protocol: "TCP", targetPort: 8080 }] as const;

function mount() {
  const anchor = document.createElement("button");
  document.body.appendChild(anchor);
  const view = render(
    <div data-testid="clipping-ancestor" style={{ overflow: "hidden" }}>
      <ServicePortPopover
        namespace="shop"
        service="web"
        ports={ports}
        preselected={80}
        forwards={[]}
        onStart={vi.fn(async () => undefined)}
        onCancel={() => undefined}
        anchor={anchor}
      />
    </div>,
  );
  return { view, anchor };
}

describe("ServicePortPopover — placement", () => {
  it("is portalled out of its (possibly clipping) ancestor", () => {
    const { view } = mount();
    const popover = screen.getByTestId("service-port-popover");
    expect(view.container.contains(popover)).toBe(false);
    expect(document.body.contains(popover)).toBe(true);
  });

  it("is position:fixed, inside the viewport, and sits on the overlay layer (z-50)", () => {
    mount();
    const popover = screen.getByTestId("service-port-popover");
    const host = popover.closest<HTMLElement>("[data-popover-host]") ?? popover;
    expect(host.style.position).toBe("fixed");
    expect(host.style.left).toMatch(/^\d+(\.\d+)?px$/);
    expect(host.style.top).toMatch(/^\d+(\.\d+)?px$/);
    expect(host.className).toMatch(/\bz-50\b/);
  });
});
