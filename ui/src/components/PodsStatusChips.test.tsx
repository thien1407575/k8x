/**
 * CS-55 (slice 55-1, part B) acceptance tests — the status chip group
 * (openspec/changes/cs-55-pod-status-sort/design.md §2.5, ui-ux.md). RED until 55-1 fills the stub.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsStatusChips from "./PodsStatusChips";
import type { StatusChip } from "../lib/filter/statusChips";

const COUNTS = { running: 5, pending: 2, failing: 3, completed: 0 } as const;
const KEYS: StatusChip[] = ["running", "pending", "failing", "completed"];
const chip = (k: StatusChip) => screen.getByTestId(`pods-status-chip-${k}`);

function setup(active: StatusChip[] = []) {
  const onToggle = vi.fn();
  render(<PodsStatusChips active={active} counts={COUNTS} onToggle={onToggle} />);
  return onToggle;
}

describe("PodsStatusChips", () => {
  it("is a labelled group with exactly four buttons, in order, with text labels", () => {
    setup();
    const group = screen.getByRole("group", { name: /status/i });
    const buttons = Array.from(group.querySelectorAll("button"));
    expect(buttons.map((b) => b.getAttribute("data-testid"))).toEqual(KEYS.map((k) => `pods-status-chip-${k}`));
    expect(buttons.map((b) => b.getAttribute("type"))).toEqual(["button", "button", "button", "button"]);
    expect(chip("running").textContent).toContain("Running");
    expect(chip("pending").textContent).toContain("Pending");
    expect(chip("failing").textContent).toContain("Failing");
    expect(chip("completed").textContent).toContain("Completed");
  });

  it("aria-pressed mirrors the active set", () => {
    setup(["failing", "pending"]);
    expect(chip("running").getAttribute("aria-pressed")).toBe("false");
    expect(chip("pending").getAttribute("aria-pressed")).toBe("true");
    expect(chip("failing").getAttribute("aria-pressed")).toBe("true");
    expect(chip("completed").getAttribute("aria-pressed")).toBe("false");
  });

  it("a click calls onToggle once with that chip (no typing needed)", () => {
    const onToggle = setup();
    fireEvent.click(chip("failing"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith("failing");
  });

  it("shows the per-chip count in its own element", () => {
    setup();
    expect(screen.getByTestId("pods-status-chip-count-running").textContent).toBe("5");
    expect(screen.getByTestId("pods-status-chip-count-failing").textContent).toBe("3");
    expect(screen.getByTestId("pods-status-chip-count-completed").textContent).toBe("0");
  });

  it("each chip has a hit target of at least 24px (Tailwind h-6 / min-h-6 or taller)", () => {
    setup();
    for (const k of KEYS) {
      expect(chip(k).className).toMatch(/(^|\s)(min-)?h-(6|7|8|9|10)(\s|$)/);
    }
  });

  it("shows a visible focus ring on keyboard focus", () => {
    setup();
    for (const k of KEYS) expect(chip(k).className).toMatch(/focus-visible:(ring|outline)/);
  });
});
