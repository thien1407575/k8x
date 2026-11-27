/** CS-34-1a [red] — section jump bar (design.md §34-1a, ui-ux §2). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import SectionJumpBar from "./SectionJumpBar";

const SECTIONS = [
  { id: "containers", title: "Containers" },
  { id: "environment", title: "Environment" },
  { id: "events", title: "Events", badge: "2" },
];

function setup(current: string | null) {
  const onJump = vi.fn();
  render(<SectionJumpBar sections={SECTIONS} current={current} onJump={onJump} />);
  const nav = screen.getByRole("navigation", { name: "Sections" });
  const items = within(nav).getAllByRole("button");
  return { onJump, items };
}

describe("SectionJumpBar", () => {
  it("lists every section in order and marks the current one", () => {
    const { items } = setup("environment");
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain("Containers");
    expect(items[1].textContent).toContain("Environment");
    expect(items[2].textContent).toContain("Events");
    expect(items[2].textContent).toContain("2");
    expect(items[1].getAttribute("aria-current")).toBe("location");
    expect(items[0].getAttribute("aria-current")).toBeNull();
  });

  it("has exactly one tab stop, on the current section", () => {
    const { items } = setup("environment");
    expect(items.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    expect(items[1].tabIndex).toBe(0);
  });

  it("click jumps", () => {
    const { items, onJump } = setup("containers");
    fireEvent.click(items[2]);
    expect(onJump).toHaveBeenCalledWith("events");
  });

  it("ArrowRight / End / ArrowLeft / Home move focus (roving)", () => {
    const { items } = setup("containers");
    items[0].focus();
    fireEvent.keyDown(items[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "End" });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "Home" });
    expect(document.activeElement).toBe(items[0]);
  });
});
