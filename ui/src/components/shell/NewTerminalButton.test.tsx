/**
 * CS-26-5 acceptance - titlebar Terminal button (design.md R-26-8, ui-ux.md
 * "Terminal button"). Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import NewTerminalButton from "./NewTerminalButton";

const SHORTCUT = "Ctrl+`";

describe("NewTerminalButton (CS-26-5)", () => {
  it("is a real button with the visible text Terminal", () => {
    render(<NewTerminalButton onClick={() => undefined} disabled={false} shortcut={SHORTCUT} />);
    const btn = screen.getByRole("button", { name: /terminal/i });
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.getAttribute("aria-label")).toBe("New terminal");
    expect(btn.textContent).toBe("");
    expect(btn.querySelector('svg[data-icon="terminal"]')).not.toBeNull();
    expect(btn.getAttribute("data-testid")).toBe("new-terminal-button");
  });

  it("shows the chord in the tooltip and exposes it via aria-keyshortcuts", () => {
    render(<NewTerminalButton onClick={() => undefined} disabled={false} shortcut={SHORTCUT} />);
    const btn = screen.getByTestId("new-terminal-button");
    expect(btn.getAttribute("title")).toBe(`New terminal (${SHORTCUT})`);
    expect(btn.getAttribute("aria-keyshortcuts")).toBe(SHORTCUT);
  });

  it("click calls onClick exactly once per click", () => {
    const onClick = vi.fn();
    render(<NewTerminalButton onClick={onClick} disabled={false} shortcut={SHORTCUT} />);
    const btn = screen.getByTestId("new-terminal-button");
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("is disabled (and inert) when `disabled`", () => {
    const onClick = vi.fn();
    render(<NewTerminalButton onClick={onClick} disabled shortcut={SHORTCUT} />);
    const btn = screen.getByTestId("new-terminal-button") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("is enabled when not disabled", () => {
    render(<NewTerminalButton onClick={() => undefined} disabled={false} shortcut={SHORTCUT} />);
    expect((screen.getByTestId("new-terminal-button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("carries no emoji / glyph-only content: an SVG icon is aria-hidden, text stays", () => {
    render(<NewTerminalButton onClick={() => undefined} disabled={false} shortcut={SHORTCUT} />);
    const btn = screen.getByTestId("new-terminal-button");
    for (const svg of Array.from(btn.querySelectorAll("svg"))) {
      expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
    expect(btn.getAttribute("aria-label")).toBe("New terminal");
    expect(btn.textContent?.trim()).toBe("");
    expect(btn.querySelector('svg[data-icon="terminal"]')).not.toBeNull();
  });
});
