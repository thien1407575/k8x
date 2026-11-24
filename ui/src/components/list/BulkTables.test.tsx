/** CS-35 S8: checkbox column of PodsTable (opt-in `bulk`), selection scope and filter behaviour. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import PodsTable from "../PodsTable";
import { MOCK_PODS } from "../../lib/mock-data";
import type { BulkConfig } from "./BulkBar";
import type { RowAccess } from "../../lib/mutation/rowAccess";

const PODS = MOCK_PODS.slice(0, 4);
const bulk: BulkConfig = {
  clusterId: "c1",
  access: { get: vi.fn(async () => "allowed" as const), clear: vi.fn() } as RowAccess,
  ops: { prepare: vi.fn(), execute: vi.fn() } as unknown as BulkConfig["ops"],
  threshold: 10,
  hiddenRows: "unselect",
};

describe("PodsTable bulk column", () => {
  it("without `bulk` there is no checkbox column and no bar", () => {
    render(<PodsTable pods={PODS} />);
    expect(screen.queryByTestId("bulk-select-all")).toBeNull();
    expect(screen.queryAllByTestId("bulk-select-row")).toHaveLength(0);
  });

  it("a row checkbox shows the bar; Clear removes it", () => {
    render(<PodsTable pods={PODS} bulk={bulk} />);
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
    fireEvent.click(screen.getAllByTestId("bulk-select-row")[1]);
    expect(screen.getByTestId("bulk-count").textContent).toMatch(/1 selected/);
    fireEvent.click(screen.getByTestId("bulk-clear"));
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
  });

  it("the header checkbox states its scope, is tri-state and selects every filtered row", () => {
    render(<PodsTable pods={PODS} bulk={bulk} />);
    const all = screen.getByTestId("bulk-select-all") as HTMLInputElement;
    expect(all.getAttribute("aria-label")).toBe(`Select all ${PODS.length} filtered rows`);
    fireEvent.click(screen.getAllByTestId("bulk-select-row")[0]);
    expect(all.indeterminate).toBe(true);
    fireEvent.click(all);
    expect(screen.getByTestId("bulk-count").textContent).toMatch(new RegExp(`${PODS.length} selected`));
    fireEvent.click(all);
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
  });

  it("shift+click selects the range", () => {
    render(<PodsTable pods={PODS} bulk={bulk} />);
    const boxes = screen.getAllByTestId("bulk-select-row");
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[2], { shiftKey: true });
    expect(screen.getByTestId("bulk-count").textContent).toMatch(/3 selected/);
  });

  it("a filtered-out row is unchecked and announced", () => {
    const { rerender } = render(<PodsTable pods={PODS} bulk={bulk} />);
    const boxes = screen.getAllByTestId("bulk-select-row");
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    rerender(<PodsTable pods={PODS.slice(1)} bulk={bulk} />);
    expect(screen.getByTestId("bulk-count").textContent).toMatch(/1 selected/);
    expect(screen.getByTestId("bulk-note").textContent).toMatch(/1 hidden row unselected/);
    const bar = screen.getByTestId("bulk-bar");
    expect(within(bar).getByTestId("bulk-delete")).toBeTruthy();
  });

  it("a checkbox click does not trigger the row click (inspector)", () => {
    const inspect = vi.fn();
    render(<PodsTable pods={PODS} bulk={bulk} rowActions={{ inspect }} openOnClick />);
    fireEvent.click(screen.getAllByTestId("bulk-select-row")[0]);
    expect(inspect).not.toHaveBeenCalled();
  });
});
