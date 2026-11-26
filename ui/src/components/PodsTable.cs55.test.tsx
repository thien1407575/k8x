/**
 * CS-55 acceptance tests (slice 55-1) — PodsTable Status header sort
 * (openspec/changes/cs-55-pod-status-sort/design.md §2.2). RED until 55-1.
 *
 * The new prop is passed through a `Record<string, unknown>` spread so this file
 * type-checks before it exists (planner convention for red UI tests). Contract:
 *   statusSort?: { sort: "asc" | "desc" | null; onSort: () => void }
 * Rows are sorted by the CALLER; the table only renders the header state.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";

const PODS: PodRow[] = [MOCK_PODS[1], MOCK_PODS[0], MOCK_PODS[2]];
const th = () => screen.getByRole("columnheader", { name: "Status" });
const props = (sort: "asc" | "desc" | null, onSort: () => void = () => undefined): Record<string, unknown> => ({
  statusSort: { sort, onSort },
});

describe("PodsTable — Status header sort (opt-in via statusSort)", () => {
  it("guard: without statusSort the Status header is plain (no button, no aria-sort)", () => {
    render(<PodsTable pods={PODS} />);
    expect(screen.queryByTestId("pods-sort-status")).toBeNull();
    expect(th().getAttribute("aria-sort")).toBeNull();
  });

  it("with statusSort: a button inside the header, text unchanged, aria-sort=none when idle", () => {
    render(<PodsTable pods={PODS} {...props(null)} />);
    const button = screen.getByTestId("pods-sort-status");
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    expect(th().contains(button)).toBe(true);
    expect(th().textContent).toBe("Status");
    expect(th().getAttribute("aria-sort")).toBe("none");
  });

  it("aria-sort follows `sort`; a click calls onSort exactly once", () => {
    const onSort = vi.fn();
    const { rerender } = render(<PodsTable pods={PODS} {...props(null, onSort)} />);
    fireEvent.click(screen.getByTestId("pods-sort-status"));
    expect(onSort).toHaveBeenCalledTimes(1);
    rerender(<PodsTable pods={PODS} {...props("asc", onSort)} />);
    expect(th().getAttribute("aria-sort")).toBe("ascending");
    rerender(<PodsTable pods={PODS} {...props("desc", onSort)} />);
    expect(th().getAttribute("aria-sort")).toBe("descending");
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("the table does not reorder rows itself (the caller sorts)", () => {
    render(<PodsTable pods={PODS} {...props("asc")} />);
    const order = screen.getAllByTestId(/^pod-row-/).map((tr) => tr.getAttribute("data-testid"));
    expect(order).toEqual(PODS.map((p) => `pod-row-${p.name}`));
  });

  it("hidden Status column: no header and no sort button", () => {
    const state: Record<string, unknown> = { columns: { hidden: ["status"] } };
    render(<PodsTable pods={PODS} {...props(null)} {...state} />);
    expect(screen.queryByRole("columnheader", { name: "Status" })).toBeNull();
    expect(screen.queryByTestId("pods-sort-status")).toBeNull();
  });

  it("coexists with the Ports sort: each header keeps its own aria-sort", () => {
    const ports: Record<string, unknown> = { portsColumn: { sortable: { sort: "asc", onSort: () => undefined } } };
    render(<PodsTable pods={PODS} {...props(null)} {...ports} />);
    expect(th().getAttribute("aria-sort")).toBe("none");
    expect(screen.getByRole("columnheader", { name: "Ports" }).getAttribute("aria-sort")).toBe("ascending");
    expect(screen.getByTestId("pods-sort-ports")).toBeTruthy();
  });
});
