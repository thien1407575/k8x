/** CS-34-1a [red] — collapsible section (design.md §34-1a, ui-ux §2). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import InspectorSection from "./InspectorSection";

function renderSection(open: boolean) {
  const onToggle = vi.fn();
  render(
    <InspectorSection id="events" title="Events (4 · 2 warnings)" count={4} open={open} onToggle={onToggle}>
      <p>BODY-CONTENT</p>
    </InspectorSection>,
  );
  return onToggle;
}

describe("InspectorSection", () => {
  it("open: the h3 button controls the rendered body", () => {
    renderSection(true);
    expect(screen.getByTestId("section-events")).toBeTruthy();
    const heading = screen.getByRole("heading", { level: 3 });
    const btn = screen.getByTestId("section-events-toggle");
    expect(heading.contains(btn)).toBe(true);
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(btn.getAttribute("aria-controls")).toBe("inspector-section-events-body");
    expect(btn.textContent).toContain("Events (4 · 2 warnings)");
    expect(document.getElementById("inspector-section-events")).toBeTruthy();
    expect(document.getElementById("inspector-section-events-body")?.textContent).toContain("BODY-CONTENT");
  });

  it("closed: the body is not in the DOM", () => {
    renderSection(false);
    expect(screen.getByTestId("section-events-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("BODY-CONTENT")).toBeNull();
  });

  it("click on an open section asks to close", () => {
    const onToggle = renderSection(true);
    fireEvent.click(screen.getByTestId("section-events-toggle"));
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it("click on a closed section asks to open", () => {
    const onToggle = renderSection(false);
    fireEvent.click(screen.getByTestId("section-events-toggle"));
    expect(onToggle).toHaveBeenCalledWith(true);
  });
});
