/** CS-34-1a [red] — shared inspector frame (design.md §34-1a, ui-ux §2). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import InspectorFrame, { deletedBannerText, type FrameState, type InspectorFrameProps } from "./InspectorFrame";

const SECTIONS = [
  { id: "containers", title: "Containers" },
  { id: "environment", title: "Environment" },
  { id: "events", title: "Events" },
];

const LABEL = "Inspector · pod/web-1";

function setup(over: Partial<InspectorFrameProps> = {}) {
  const props: InspectorFrameProps = {
    idPrefix: "inspector",
    ariaLabel: LABEL,
    kindLabel: "Pod",
    name: "web-1",
    sections: SECTIONS,
    state: { kind: "ready" },
    onRefresh: vi.fn(),
    onCopyName: vi.fn(),
    onClose: vi.fn(),
    onJump: vi.fn(),
    menu: <button role="menuitem">Delete</button>,
    summary: <span>SUMMARY</span>,
    children: <div>SECTIONS-BODY</div>,
    ...over,
  };
  render(<InspectorFrame {...props} />);
  return props;
}

describe("deletedBannerText", () => {
  it("uses local HH:MM:SS, zero-padded, 24 h", () => {
    expect(deletedBannerText("web-1", new Date(2026, 10, 23, 7, 5, 9))).toBe("web-1 was deleted. Last seen 07:05:09.");
    expect(deletedBannerText("web-1", new Date(2026, 10, 23, 23, 59, 0))).toBe("web-1 was deleted. Last seen 23:59:00.");
  });
});

describe("InspectorFrame", () => {
  it("renders a labelled region with header, summary, jump bar and body", () => {
    setup();
    const region = screen.getByRole("region", { name: LABEL });
    for (const part of ["header", "summary", "jump", "body"]) {
      expect(within(region).getByTestId(`inspector-${part}`)).toBeTruthy();
    }
    expect(within(screen.getByTestId("inspector-header")).getByText("web-1")).toBeTruthy();
    expect(screen.getByTestId("inspector-summary").textContent).toContain("SUMMARY");
    expect(screen.getByTestId("inspector-body").textContent).toContain("SECTIONS-BODY");
    expect(within(region).getByRole("navigation", { name: "Sections" })).toBeTruthy();
    expect(screen.queryByTestId("inspector-deleted")).toBeNull();
  });

  it("header controls call their handlers", () => {
    const p = setup();
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    fireEvent.click(screen.getByTestId("inspector-copy-name"));
    fireEvent.click(screen.getByTestId("inspector-close"));
    expect(p.onRefresh).toHaveBeenCalledTimes(1);
    expect(p.onCopyName).toHaveBeenCalledTimes(1);
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("uses the given test-id prefix", () => {
    setup({ idPrefix: "object-inspector" });
    expect(screen.getByTestId("object-inspector-refresh")).toBeTruthy();
    expect(screen.getByTestId("object-inspector-close")).toBeTruthy();
    expect(screen.queryByTestId("inspector-refresh")).toBeNull();
  });

  it("Esc closes the open overflow menu first, then the panel", () => {
    const p = setup();
    fireEvent.click(screen.getByTestId("inspector-menu"));
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
    const region = screen.getByRole("region", { name: LABEL });
    fireEvent.keyDown(region, { key: "Escape" });
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(region, { key: "Escape" });
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("Alt+digit does nothing when section shortcuts are off (default)", () => {
    const p = setup();
    fireEvent.keyDown(screen.getByRole("region", { name: LABEL }), { key: "2", code: "Digit2", altKey: true });
    expect(p.onJump).not.toHaveBeenCalled();
  });

  it("Alt+2 jumps to the second section when enabled; out-of-range digits are ignored", () => {
    const p = setup({ sectionShortcuts: true });
    const region = screen.getByRole("region", { name: LABEL });
    fireEvent.keyDown(region, { key: "2", code: "Digit2", altKey: true });
    expect(p.onJump).toHaveBeenCalledWith("environment");
    fireEvent.keyDown(region, { key: "9", code: "Digit9", altKey: true });
    expect(p.onJump).toHaveBeenCalledTimes(1);
  });

  it("deleted: status banner, snapshot kept but inert, Refresh disabled", () => {
    const state: FrameState = { kind: "deleted", lastSeen: new Date(2026, 10, 23, 9, 8, 7) };
    setup({ state });
    const banner = screen.getByTestId("inspector-deleted");
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toContain("web-1 was deleted. Last seen 09:08:07.");
    const body = screen.getByTestId("inspector-body");
    expect(body.textContent).toContain("SECTIONS-BODY");
    expect(body.hasAttribute("inert")).toBe(true);
    const refresh = screen.getByTestId("inspector-refresh");
    expect(refresh.hasAttribute("disabled") || refresh.getAttribute("aria-disabled") === "true").toBe(true);
  });

  it.each(["error", "forbidden"] as const)("%s shows the message with Retry", (kind) => {
    const onRetry = vi.fn();
    setup({ ariaLabel: `x-${kind}`, state: { kind, message: `MSG-${kind}`, onRetry } });
    const region = screen.getByRole("region", { name: `x-${kind}` });
    expect(within(region).getByText(`MSG-${kind}`)).toBeTruthy();
    fireEvent.click(within(region).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
