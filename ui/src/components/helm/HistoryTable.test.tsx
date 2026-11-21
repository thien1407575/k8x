/**
 * CS-33 slice 33-3a acceptance - `components/helm/HistoryTable.tsx` (ui-ux.md sections 3/4).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function HistoryTable(props: {
 *     slot: Slot<RevisionRow[]>;                  // lib/helm/useReleaseDetail
 *     current: number;                            // the release's current revision
 *     onRollback: (revision: number) => void;     // "Rollback to N..." opens the dialog
 *     onRetry: () => void;
 *   }): JSX.Element
 * Test ids: helm-loading, helm-empty, helm-history-row-<rev>, helm-rollback-<rev> (absent for the
 * current revision), helm-history-more (shown when 256 rows), helm-unavailable (+ -hint),
 * helm-retry.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import HistoryTable from "./HistoryTable";
import { ALL_REASONS, HISTORY_OK, HOSTILE, hintOf, manyRevisionRows } from "../../lib/helm/fixtures";
import type { Slot } from "../../lib/helm/useReleaseDetail";
import type { RevisionRow } from "../../lib/bindings";

const rows = (): RevisionRow[] => (HISTORY_OK.state === "available" ? HISTORY_OK.revisions : []);

function mount(slot: Slot<RevisionRow[]>, current = 7) {
  const cb = { onRollback: vi.fn(), onRetry: vi.fn() };
  const utils = render(<HistoryTable slot={slot} current={current} {...cb} />);
  return { ...cb, ...utils };
}

describe("HistoryTable", () => {
  it("loading", () => {
    mount({ state: "loading" });
    expect(screen.getByTestId("helm-loading")).toBeTruthy();
  });

  it("lists revisions newest first with status and chart", () => {
    mount({ state: "available", data: rows() });
    const all = screen.getAllByTestId(/^helm-history-row-/);
    expect(all.map((r) => r.getAttribute("data-testid"))).toEqual(["helm-history-row-7", "helm-history-row-6", "helm-history-row-5"]);
    expect(all[0].textContent).toContain("deployed");
    expect(all[1].textContent).toContain("web-1.4.1");
  });

  it("Rollback is offered for every revision except the current one", () => {
    const { onRollback } = mount({ state: "available", data: rows() });
    expect(screen.queryByTestId("helm-rollback-7")).toBeNull();
    fireEvent.click(screen.getByTestId("helm-rollback-6"));
    expect(onRollback).toHaveBeenCalledWith(6);
    expect(screen.getByTestId("helm-rollback-6").textContent).toMatch(/Rollback to 6/);
  });

  it("a single-revision history has no rollback target", () => {
    mount({ state: "available", data: [rows()[0]] }, 7);
    expect(screen.queryByTestId(/^helm-rollback-/)).toBeNull();
  });

  it("empty history", () => {
    mount({ state: "available", data: [] });
    expect(screen.getByTestId("helm-empty")).toBeTruthy();
  });

  it("256 rows: a cap note", () => {
    mount({ state: "available", data: manyRevisionRows(256) }, 256);
    expect(screen.getByTestId("helm-history-more")).toBeTruthy();
  });

  it("fewer than 256 rows: no cap note", () => {
    mount({ state: "available", data: manyRevisionRows(10) }, 10);
    expect(screen.queryByTestId("helm-history-more")).toBeNull();
  });

  it("hostile descriptions are inert text (NIT-5)", () => {
    const { container } = mount({ state: "available", data: rows() });
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
  });

  it.each(ALL_REASONS)("unavailable %s: hint + Retry", (reason) => {
    const { onRetry } = mount({ state: "unavailable", reason, hint: hintOf(reason) });
    expect(screen.getByTestId("helm-unavailable").getAttribute("data-reason")).toBe(reason);
    expect(screen.getByTestId("helm-unavailable-hint").textContent).toBe(hintOf(reason));
    fireEvent.click(screen.getByTestId("helm-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
