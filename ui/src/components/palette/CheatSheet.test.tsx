/**
 * CS-16a acceptance — `?` cheat-sheet overlay (ui-shell §6.3/§10, UXR-22;
 * DOM contract in the component header).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import CheatSheet from "./CheatSheet";
import type { CheatSheetSection } from "../../lib/commands/cheatsheet";

const SECTIONS: CheatSheetSection[] = [
  {
    heading: "Global",
    entries: [
      { keys: "Ctrl+Shift+P", title: "Show Command Palette", commandId: "workbench.showPalette" },
      { keys: "?", title: "Show Keyboard Shortcuts", commandId: "workbench.showKeybindings" },
    ],
  },
  {
    heading: "Coming from k9s",
    entries: [{ keys: "", title: "Ctrl+K does not kill a pod in k8x", commandId: null }],
  },
];

describe("CheatSheet", () => {
  it("renders a labelled modal dialog with sections and entries", () => {
    render(<CheatSheet sections={SECTIONS} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("data-testid")).toBe("cheat-sheet");
    const sections = screen.getAllByTestId("cheat-section");
    expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual(["Global", "Coming from k9s"]);
    const global = within(sections[0]).getAllByTestId("cheat-entry");
    expect(global).toHaveLength(2);
    expect(within(global[0]).getByText("Ctrl+Shift+P").tagName).toBe("KBD");
    expect(global[0].textContent).toContain("Show Command Palette");
    const note = within(sections[1]).getByTestId("cheat-entry");
    expect(note.querySelector("kbd")).toBeNull();
    expect(note.textContent).toBe("Ctrl+K does not kill a pod in k8x");
  });

  it("focuses the close button and closes on Escape, ? or the button", () => {
    const onClose = vi.fn();
    render(<CheatSheet sections={SECTIONS} onClose={onClose} />);
    const close = screen.getByTestId("cheat-close");
    expect(close.getAttribute("aria-label")).toBe("Close keyboard shortcuts");
    expect(document.activeElement).toBe(close);
    expect(fireEvent.keyDown(close, { key: "Escape" })).toBe(false);
    expect(fireEvent.keyDown(close, { key: "?", shiftKey: true })).toBe(false);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("keys it consumes never reach the window listener", () => {
    const onClose = vi.fn();
    const spy = vi.fn();
    window.addEventListener("keydown", spy);
    try {
      render(<CheatSheet sections={SECTIONS} onClose={onClose} />);
      const close = screen.getByTestId("cheat-close");
      fireEvent.keyDown(close, { key: "?", shiftKey: true });
      fireEvent.keyDown(close, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", spy);
    }
  });

  it("renders text only", () => {
    const evil = "<b>x</b>";
    render(<CheatSheet sections={[{ heading: evil, entries: [{ keys: evil, title: evil, commandId: null }] }]} onClose={vi.fn()} />);
    expect(document.querySelector("b")).toBeNull();
    expect(screen.getAllByText(evil).length).toBe(3);
  });
});
