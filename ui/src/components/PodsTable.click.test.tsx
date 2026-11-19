/**
 * CS-21-2a acceptance - PodsTable single-click open (`openOnClick`,
 * design.md section 21-2a). CS-08a selection tests stay untouched.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable, { type PodRowActions } from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

const PODS = MOCK_PODS.slice(0, 4);
const row = (i: number) => screen.getByTestId(`pod-row-${PODS[i].name}`);

function setup(props: { openOnClick?: boolean; actions?: PodRowActions } = {}) {
  const inspect = vi.fn();
  const actions: PodRowActions = props.actions ?? { inspect };
  render(<PodsTable pods={PODS} rowActions={actions} onOpenLogs={() => {}} openOnClick={props.openOnClick} />);
  return { inspect };
}

describe("PodsTable — openOnClick", () => {
  it("click selects the row and opens it", () => {
    const { inspect } = setup({ openOnClick: true });
    fireEvent.click(screen.getByText(PODS[1].name));
    expect(row(1).getAttribute("aria-selected")).toBe("true");
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspect.mock.calls[0][0].name).toBe(PODS[1].name);
  });

  it("clicking another row retargets (one call per click)", () => {
    const { inspect } = setup({ openOnClick: true });
    fireEvent.click(screen.getByText(PODS[0].name));
    fireEvent.click(screen.getByText(PODS[2].name));
    expect(inspect.mock.calls.map((c) => c[0].name)).toEqual([PODS[0].name, PODS[2].name]);
  });

  it("clicking the Logs button opens logs only, not the inspector", () => {
    const logs = vi.fn();
    const inspect = vi.fn();
    render(<PodsTable pods={PODS} rowActions={{ inspect, logs }} onOpenLogs={logs} openOnClick />);
    fireEvent.click(screen.getByLabelText(`Logs for ${PODS[0].name}`));
    expect(inspect).not.toHaveBeenCalled();
  });

  it("default (no openOnClick): click only selects", () => {
    const { inspect } = setup();
    fireEvent.click(screen.getByText(PODS[1].name));
    expect(row(1).getAttribute("aria-selected")).toBe("true");
    expect(inspect).not.toHaveBeenCalled();
  });

  it("keyboard arrows move selection without opening; Enter opens", () => {
    const { inspect } = setup({ openOnClick: true });
    const grid = screen.getByTestId("pods-scroll");
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(inspect).not.toHaveBeenCalled();
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspect.mock.calls[0][0].name).toBe(PODS[1].name);
  });
});
