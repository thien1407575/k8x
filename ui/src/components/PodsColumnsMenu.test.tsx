/**
 * CS-06b-2c-1 acceptance tests — the pods columns menu (hide/show, UXR-11;
 * openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §PodsColumnsMenu).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsColumnsMenu from "./PodsColumnsMenu";
import type { PodColumnId } from "../lib/table/podColumns";

const AVAILABLE: PodColumnId[] = ["status", "name", "ready", "restarts", "node", "ip", "age"];

describe("PodsColumnsMenu (CS-06b-2c-1)", () => {
  it("a Columns button toggles the menu; one checkbox item per available column except Name", () => {
    render(<PodsColumnsMenu columns={{ hidden: ["node"] }} available={AVAILABLE} onChange={() => undefined} />);
    const button = screen.getByTestId("pods-columns-button");
    expect(button.tagName).toBe("BUTTON");
    expect(button.textContent).toContain("Columns");
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("pods-columns-menu")).toBeNull();

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("pods-columns-menu").getAttribute("role")).toBe("menu");
    const items = screen.getAllByRole("menuitemcheckbox");
    expect(items.map((i) => i.textContent)).toEqual(["Status", "Ready", "Restarts", "Node", "IP", "Age"]);
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "true", "true", "false", "true", "true"]);
    expect(screen.queryByTestId("pods-column-toggle-name")).toBeNull();
    expect(document.activeElement).toBe(items[0]);

    fireEvent.click(button);
    expect(screen.queryByTestId("pods-columns-menu")).toBeNull();
  });

  it("toggling an item calls onChange with the next state; the menu stays open", () => {
    const onChange = vi.fn();
    render(<PodsColumnsMenu columns={{ hidden: ["node"] }} available={AVAILABLE} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("pods-columns-button"));
    fireEvent.click(screen.getByTestId("pods-column-toggle-ip"));
    fireEvent.click(screen.getByTestId("pods-column-toggle-node"));
    expect(onChange.mock.calls).toEqual([[{ hidden: ["node", "ip"] }], [{}]]);
    expect(screen.getByTestId("pods-columns-menu")).toBeTruthy();
  });

  it("Reset columns clears the state (disabled when already default); Escape closes and refocuses the button", () => {
    const onChange = vi.fn();
    const { rerender } = render(<PodsColumnsMenu columns={{}} available={AVAILABLE} onChange={onChange} />);
    const button = screen.getByTestId("pods-columns-button");
    fireEvent.click(button);
    expect((screen.getByTestId("pods-columns-reset") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByTestId("pods-columns-menu"), { key: "Escape" });
    expect(screen.queryByTestId("pods-columns-menu")).toBeNull();
    expect(document.activeElement).toBe(button);

    rerender(<PodsColumnsMenu columns={{ widths: { age: 64 } }} available={AVAILABLE} onChange={onChange} />);
    fireEvent.click(button);
    const reset = screen.getByTestId("pods-columns-reset") as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    expect(reset.getAttribute("role")).toBe("menuitem");
    fireEvent.click(reset);
    expect(onChange.mock.calls).toEqual([[{}]]);
    expect(screen.queryByTestId("pods-columns-menu")).toBeNull();
  });
});
