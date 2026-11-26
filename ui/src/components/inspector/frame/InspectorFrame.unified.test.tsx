/**
 * CS-46 [red] — unified frame header (design.md §3, spec "One header", "One
 * navigation level", "One close"). New OPTIONAL props on `InspectorFrame`:
 *   eyebrow?: string                      // "Deployment · checkout"
 *   badge?: ReactNode                     // status badge next to the name
 *   tabs?: { items: { id: string; label: string; count?: number }[]; selected: string; onSelect: (id: string) => void }
 * With `tabs` present the jump bar is NOT rendered (one level only) and the frame
 * adds no Copy-name/Refresh buttons of its own: they are model actions in `actions`.
 *
 * Fails today: no eyebrow, a `Sections` jump bar instead of a tablist, and the
 * frame always renders its own Copy name + Refresh.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import InspectorFrame, { type InspectorFrameProps } from "./InspectorFrame";

function setup(over: Record<string, unknown> = {}) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const props = {
    idPrefix: "inspector",
    ariaLabel: "Deployment web",
    kindLabel: "Deployment",
    name: "web",
    eyebrow: "Deployment · checkout",
    badge: <span data-testid="badge">Degraded</span>,
    sections: [],
    state: { kind: "ready" },
    onClose,
    actions: <button type="button" aria-label="Copy name" />,
    tabs: {
      items: [
        { id: "overview", label: "Overview" },
        { id: "events", label: "Events", count: 2 },
        { id: "yaml", label: "YAML" },
      ],
      selected: "overview",
      onSelect,
    },
    children: <div>BODY</div>,
    ...over,
  } as unknown as InspectorFrameProps;
  render(<InspectorFrame {...props} />);
  return { onSelect, onClose };
}

const header = () => screen.getByTestId("inspector-header");

describe("InspectorFrame — unified header", () => {
  it("shows the eyebrow, the name exactly once, and the badge", () => {
    setup();
    expect(within(header()).getByText("Deployment · checkout")).toBeTruthy();
    expect(within(header()).getAllByText("web")).toHaveLength(1);
    expect(within(header()).getByTestId("badge").textContent).toBe("Degraded");
  });

  it("has exactly one close button", () => {
    const { onClose } = setup();
    const closes = within(header()).getAllByRole("button", { name: /close/i });
    expect(closes).toHaveLength(1);
    fireEvent.click(closes[0]!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not add its own Copy name or Refresh when the model supplies actions", () => {
    setup();
    expect(within(header()).getAllByRole("button", { name: "Copy name" })).toHaveLength(1); // the model's
    expect(within(header()).queryByRole("button", { name: "Refresh" })).toBeNull();
  });
});

describe("InspectorFrame — one navigation level", () => {
  it("renders ONE tablist and no Sections jump bar", () => {
    setup();
    expect(screen.getAllByRole("tablist")).toHaveLength(1);
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
    expect(screen.queryByTestId("inspector-jump")).toBeNull();
  });

  it("marks the selected tab, shows a count, and reports a selection", () => {
    const { onSelect } = setup();
    expect(screen.getByRole("tab", { name: /^Overview/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /^Events/ }).textContent).toContain("2");
    fireEvent.click(screen.getByRole("tab", { name: /^YAML/ }));
    expect(onSelect).toHaveBeenCalledWith("yaml");
  });

  it("the body is the tabpanel of the selected tab", () => {
    setup();
    const panel = screen.getByRole("tabpanel");
    expect(panel.textContent).toContain("BODY");
    expect(panel.getAttribute("aria-labelledby")).toBeTruthy();
  });
});
