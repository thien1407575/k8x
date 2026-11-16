/**
 * CS-21 21-2a.1 (R3, Opus) - PodsTable `onSelectionChange`: fired when arrow keys
 * change the selection; not on mount.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

const PODS = MOCK_PODS.slice(0, 4);

describe("PodsTable — onSelectionChange", () => {
  it("is not called on mount; arrows call it with the newly selected pod", () => {
    const onSelectionChange = vi.fn();
    render(
      <PodsTable pods={PODS} rowActions={{ inspect: () => {} }} onOpenLogs={() => {}} onSelectionChange={onSelectionChange} />,
    );
    expect(onSelectionChange).not.toHaveBeenCalled();
    const grid = screen.getByTestId("pods-scroll");
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    const first = onSelectionChange.mock.calls[0][0];
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(onSelectionChange).toHaveBeenCalledTimes(2);
    const second = onSelectionChange.mock.calls[1][0];
    expect(second.name).not.toBe(first.name);
    expect(screen.getByTestId(`pod-row-${second.name}`).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    expect(onSelectionChange).toHaveBeenCalledTimes(3);
    expect(onSelectionChange.mock.calls[2][0].name).toBe(first.name);
  });
});
