/**
 * cs-ui-q3 [red] slice q3-3 acceptance: the inline Logs row action is a ghost
 * icon button, visible on hover/selected/focus like the row menu (principle 4).
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

describe("PodsTable Logs row action (q3-3)", () => {
  it("is unboxed at rest, restores on hover/focus-within/selected, and stays focusable", () => {
    render(<PodsTable pods={[MOCK_PODS[1]]} onOpenLogs={vi.fn()} />);
    const btn = screen.getByRole("button", { name: `Logs for ${MOCK_PODS[1].name}` });
    const cls = (btn.getAttribute("class") ?? "").split(/\s+/);
    expect(cls).not.toContain("border-border");
    expect(cls).not.toContain("bg-panel");
    expect(cls).toEqual(expect.arrayContaining(["min-h-hit", "min-w-hit", "group-hover:opacity-100", "group-focus-within:opacity-100", "group-aria-selected:opacity-100"]));
    expect(btn.getAttribute("tabindex")).not.toBe("-1");
  });
});
