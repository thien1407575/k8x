/**
 * CS-46-1 (implementer-owned) — keyboard and state rules of the unified tablist
 * (design.md §3). The header/one-level cases live in InspectorFrame.unified.test.tsx.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import InspectorFrame, { type FrameState } from "./InspectorFrame";

function setup(over: { state?: FrameState; sectionShortcuts?: boolean; selected?: string } = {}) {
  const onSelect = vi.fn();
  render(
    <InspectorFrame
      idPrefix="inspector"
      ariaLabel="Deployment web"
      kindLabel="Deployment"
      name="web"
      eyebrow="Deployment · ns"
      sections={[]}
      state={over.state ?? { kind: "ready" }}
      sectionShortcuts={over.sectionShortcuts}
      tabs={{
        items: [
          { id: "overview", label: "Overview" },
          { id: "yaml", label: "YAML" },
          { id: "events", label: "Events" },
        ],
        selected: over.selected ?? "overview",
        onSelect,
      }}
    >
      <div>BODY</div>
    </InspectorFrame>,
  );
  return { onSelect };
}

const tab = (name: RegExp) => screen.getByRole("tab", { name });
const panel = () => screen.getByRole("region", { name: "Deployment web" });

describe("InspectorFrame tabs — keyboard", () => {
  it("uses a roving tab stop on the selected tab", () => {
    setup({ selected: "yaml" });
    expect(tab(/^YAML/).getAttribute("tabindex")).toBe("0");
    expect(tab(/^Overview/).getAttribute("tabindex")).toBe("-1");
    expect(tab(/^Events/).getAttribute("tabindex")).toBe("-1");
  });

  it("ArrowRight/ArrowLeft wrap, Home/End jump (focus only)", () => {
    const { onSelect } = setup();
    tab(/^Overview/).focus();
    fireEvent.keyDown(tab(/^Overview/), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tab(/^Events/));
    fireEvent.keyDown(tab(/^Events/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/^Overview/));
    fireEvent.keyDown(tab(/^Overview/), { key: "End" });
    expect(document.activeElement).toBe(tab(/^Events/));
    fireEvent.keyDown(tab(/^Events/), { key: "Home" });
    expect(document.activeElement).toBe(tab(/^Overview/));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("Alt+n selects tab n when shortcuts are on", () => {
    const { onSelect } = setup({ sectionShortcuts: true });
    fireEvent.keyDown(panel(), { altKey: true, code: "Digit2", key: "2" });
    expect(onSelect).toHaveBeenCalledWith("yaml");
    expect(tab(/^Events/).getAttribute("aria-keyshortcuts")).toBe("Alt+3");
  });

  it("Alt+n does nothing without the shortcut setting", () => {
    const { onSelect } = setup();
    fireEvent.keyDown(panel(), { altKey: true, code: "Digit2", key: "2" });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("InspectorFrame tabs — states", () => {
  it("deleted: tablist stays, banner shows, body is inert", () => {
    setup({ state: { kind: "deleted", lastSeen: new Date(2026, 0, 1, 9, 5, 7) } });
    expect(screen.getByRole("tablist", { name: "Inspector views" })).toBeTruthy();
    expect(screen.getByTestId("inspector-deleted").textContent).toBe("web was deleted. Last seen 09:05:07.");
    expect(screen.getByTestId("inspector-body").hasAttribute("inert")).toBe(true);
  });

  it("loading: skeleton only, no tablist and no tabpanel", () => {
    setup({ state: { kind: "loading" } });
    expect(screen.getByTestId("inspector-skeleton")).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
  });

  it("error: alert with Retry, no tablist", () => {
    const onRetry = vi.fn();
    setup({ state: { kind: "error", message: "boom", onRetry } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("the tabpanel is labelled by the selected tab", () => {
    setup({ selected: "events" });
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("inspector-tab-events");
    expect(tab(/^Events/).getAttribute("id")).toBe("inspector-tab-events");
  });
});
