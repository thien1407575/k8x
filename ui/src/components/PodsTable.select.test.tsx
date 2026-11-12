/**
 * CS-08a acceptance tests — PodsTable row selection + letter keys (UXR-5,
 * ui-shell §6.3; openspec/changes/cs-08a-row-keys-describe/design.md §PodsTable).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable, { type PodRowActions } from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

const PODS = MOCK_PODS.slice(0, 4);

const grid = () => screen.getByTestId("pods-scroll");
const row = (i: number) => screen.getByTestId(`pod-row-${PODS[i].name}`);
const selectedRows = () => document.querySelectorAll('tr[aria-selected="true"]');
const key = (k: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(grid(), { key: k, ...mods });

function setup(actions: PodRowActions = {}) {
  const utils = render(<PodsTable pods={PODS} rowActions={actions} onOpenLogs={actions.logs} />);
  grid().focus();
  return utils;
}

describe("PodsTable — selection (CS-08a)", () => {
  it("without rowActions the table has no selection and no keys", () => {
    render(<PodsTable pods={PODS} />);
    expect(grid().hasAttribute("tabindex")).toBe(false);
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    expect(selectedRows()).toHaveLength(0);
    expect(screen.queryByTestId("row-action-hint")).toBeNull();
  });

  it("with rowActions the grid is focusable and starts with no selection", () => {
    setup();
    expect(grid().getAttribute("tabindex")).toBe("0");
    expect(selectedRows()).toHaveLength(0);
    expect(grid().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("arrow keys select rows and drive aria-activedescendant", () => {
    setup();
    key("ArrowDown");
    expect(row(0).getAttribute("aria-selected")).toBe("true");
    expect(grid().getAttribute("aria-activedescendant")).toBe(row(0).id);
    expect(row(0).id).not.toBe("");
    key("ArrowDown");
    key("ArrowDown");
    expect(row(2).getAttribute("aria-selected")).toBe("true");
    key("ArrowUp");
    expect(row(1).getAttribute("aria-selected")).toBe("true");
    expect(selectedRows()).toHaveLength(1);
    key("End");
    expect(row(3).getAttribute("aria-selected")).toBe("true");
    key("Home");
    expect(row(0).getAttribute("aria-selected")).toBe("true");
    expect(grid().getAttribute("aria-activedescendant")).toBe(row(0).id);
  });

  it("move keys are preventDefault-ed (no page scroll)", () => {
    setup();
    const ev = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    grid().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("clicking a row selects it and focuses the grid", () => {
    setup();
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(screen.getByText(PODS[2].name));
    expect(row(2).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(grid());
  });

  it("selection follows the row by key across updates and keeps the index when it disappears", () => {
    const { rerender } = setup();
    key("ArrowDown");
    key("ArrowDown"); // PODS[1]
    rerender(<PodsTable pods={[PODS[3], PODS[0], PODS[1], PODS[2]]} rowActions={{}} />);
    expect(screen.getByTestId(`pod-row-${PODS[1].name}`).getAttribute("aria-selected")).toBe("true");
    // PODS[1] (index 2 now) deleted → cursor stays at index 2 → PODS[2]
    rerender(<PodsTable pods={[PODS[3], PODS[0], PODS[2]]} rowActions={{}} />);
    expect(screen.getByTestId(`pod-row-${PODS[2].name}`).getAttribute("aria-selected")).toBe("true");
    expect(selectedRows()).toHaveLength(1);
  });
});

describe("PodsTable — row letter keys (CS-08a)", () => {
  it("Enter / d / l call their handler with the selected pod", () => {
    const actions = { inspect: vi.fn(), describe: vi.fn(), logs: vi.fn() };
    setup(actions);
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");
    key("d");
    key("l");
    for (const fn of [actions.inspect, actions.describe, actions.logs]) {
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn.mock.calls[0][0]).toMatchObject({ name: PODS[1].name, namespace: PODS[1].namespace });
    }
  });

  it("action keys without a selected row do nothing", () => {
    const actions = { inspect: vi.fn(), describe: vi.fn(), logs: vi.fn() };
    setup(actions);
    key("Enter");
    key("d");
    key("s");
    expect(actions.inspect).not.toHaveBeenCalled();
    expect(actions.describe).not.toHaveBeenCalled();
    expect(screen.queryByTestId("row-action-hint")).toBeNull();
  });

  it("keys of features that do not exist yet show a hint and call nothing", () => {
    const actions = { inspect: vi.fn(), describe: vi.fn(), logs: vi.fn() };
    setup(actions);
    key("ArrowDown");
    key("s");
    const hint = screen.getByTestId("row-action-hint");
    expect(hint.getAttribute("role")).toBe("status");
    expect(hint.textContent).toBe("Shell (s) is not available yet");
    key("y");
    expect(screen.getByTestId("row-action-hint").textContent).toBe("YAML (y) is not available yet");
    key("F", { shiftKey: true });
    expect(screen.getByTestId("row-action-hint").textContent).toBe(
      "Port forward (Shift+F) is not available yet",
    );
    key("ArrowDown");
    expect(screen.queryByTestId("row-action-hint")).toBeNull();
    expect(actions.inspect).not.toHaveBeenCalled();
    expect(actions.describe).not.toHaveBeenCalled();
    expect(actions.logs).not.toHaveBeenCalled();
  });

  it("modifier chords, g, Delete and unknown letters do nothing", () => {
    const actions = { inspect: vi.fn(), describe: vi.fn(), logs: vi.fn() };
    setup(actions);
    key("ArrowDown");
    key("d", { ctrlKey: true });
    key("d", { metaKey: true });
    key("l", { altKey: true });
    key("Enter", { ctrlKey: true });
    key("g");
    key("Delete");
    key("x");
    for (const fn of Object.values(actions)) expect(fn).not.toHaveBeenCalled();
    expect(screen.queryByTestId("row-action-hint")).toBeNull();
  });

  it("view keys are not swallowed: / and r bubble un-prevented", () => {
    setup({ inspect: vi.fn() });
    key("ArrowDown");
    for (const k of ["/", "r"]) {
      const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
      grid().dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
  });

  it("Enter on the row's Logs button opens logs only — never the inspector", () => {
    const actions = { inspect: vi.fn(), describe: vi.fn(), logs: vi.fn() };
    setup(actions);
    key("ArrowDown");
    const button = screen.getByRole("button", { name: `Logs for ${PODS[0].name}` });
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.keyDown(button, { key: "d" });
    expect(actions.inspect).not.toHaveBeenCalled();
    expect(actions.describe).not.toHaveBeenCalled();
  });
});
