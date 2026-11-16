/**
 * CS-21-2a acceptance - ResourceTable `onRowAction` (header of the prop in
 * ./ResourceTable.tsx; design.md section 21-2a). CS-13a-2 tests stay untouched.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResourceTable, { type ListTableFn } from "./ResourceTable";
import type { ListTableArgs, ResourceTablePage, TableRow } from "../lib/api";
import { MOCK_TABLES } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";
import type { RowAction } from "../lib/table/rowKeys";

const FIX = MOCK_TABLES["apps/v1/deployments"];
const activity: Activity = {
  id: "a-7",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
};
const rows: TableRow[] = ["alpha", "beta", "gamma"].map((name) => ({
  uid: `uid-${name}`,
  name,
  namespace: "checkout",
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, "1/1", "1", "1", "1d"],
}));
const list: ListTableFn = async (args: ListTableArgs) =>
  ({
    clusterId: args.clusterId,
    gvr: "apps/v1/deployments",
    namespaced: true,
    namespace: args.namespace,
    columns: structuredClone(FIX.columns),
    rows: structuredClone(rows),
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  }) satisfies ResourceTablePage;

async function mount(onRowAction?: (a: RowAction, r: TableRow) => void) {
  render(<ResourceTable activity={activity} listTable={list} viewportHeight={600} onRowAction={onRowAction} />);
  await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(3));
  return screen.getByTestId("resource-scroll");
}

describe("ResourceTable — onRowAction", () => {
  it("click selects and opens that row", async () => {
    const fn = vi.fn();
    await mount(fn);
    fireEvent.click(screen.getByText("beta"));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0]).toBe("inspect");
    expect(fn.mock.calls[0][1].name).toBe("beta");
    expect(screen.getAllByTestId("resource-row")[1].getAttribute("aria-selected")).toBe("true");
  });

  it("Enter opens the selected row; y asks for YAML; d for describe", async () => {
    const fn = vi.fn();
    const grid = await mount(fn);
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(fn).not.toHaveBeenCalled();
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(grid, { key: "y" });
    fireEvent.keyDown(grid, { key: "d" });
    expect(fn.mock.calls.map((c) => [c[0], c[1].name])).toEqual([
      ["inspect", "beta"],
      ["yaml", "beta"],
      ["describe", "beta"],
    ]);
    expect(screen.queryByTestId("resource-row-hint")).toBeNull();
  });

  it("other letter keys keep the not-available hint; no selection -> nothing", async () => {
    const fn = vi.fn();
    const grid = await mount(fn);
    grid.focus();
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(fn).not.toHaveBeenCalled();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "s" });
    expect(screen.getByTestId("resource-row-hint").textContent).toBe("Shell (s) is not available yet");
    expect(fn).not.toHaveBeenCalled();
  });

  it("without onRowAction nothing changes: click selects only, Enter shows the hint", async () => {
    const grid = await mount(undefined);
    fireEvent.click(screen.getByText("alpha"));
    grid.focus();
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(screen.getByTestId("resource-row-hint").textContent).toBe("Inspector (Enter) is not available yet");
  });
});
