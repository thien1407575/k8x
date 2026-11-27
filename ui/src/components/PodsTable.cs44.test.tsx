/**
 * CS-44 (44-2) acceptance — PodsTable: Warning column (opt-in `warnings` prop) and ONE Actions
 * header (design.md section 7). Planner-owned, READ-ONLY for implementers.
 * New props go through a `Record<string, unknown>` spread. RED until 44-2.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { BulkConfig } from "./list/BulkBar";
import type { RowMenuConfig } from "./list/RowMenu";
import type { RowAccess } from "../lib/mutation/rowAccess";

const A = MOCK_PODS[1];
const B = MOCK_PODS[2];
const PODS = [A, B];
const headerTexts = () => screen.getAllByRole("columnheader").map((h) => h.textContent);
const key = (p: { namespace?: string | null; name: string }) => `${p.namespace ?? ""}/${p.name}`;

const warn = (n: number): Record<string, unknown> => ({
  warnings: new Map([[key(A), { reason: "BackOff", message: "Back-off restarting failed container", count: n }]]),
});

describe("PodsTable — Warning column (opt-in)", () => {
  it("guard: without `warnings` there is no Warning header", () => {
    render(<PodsTable pods={PODS} />);
    expect(headerTexts()).not.toContain("Warning");
  });

  it("with `warnings`: header sits right after Restarts", () => {
    render(<PodsTable pods={PODS} {...warn(1)} />);
    expect(headerTexts()).toEqual(["Status", "Name", "Ready", "Restarts", "Warning", "Node", "IP", "Age"]);
  });

  it("cell: reason as text, message as tooltip; no event → the empty glyph", () => {
    render(<PodsTable pods={PODS} {...warn(1)} />);
    const a = screen.getByTestId(`pod-warning-${A.name}`);
    expect(a.textContent).toBe("BackOff");
    expect(a.getAttribute("title")).toBe("Back-off restarting failed container");
    expect(screen.getByTestId(`pod-warning-${B.name}`).textContent).toBe("—");
  });

  it("count > 1 shows `reason ×N`", () => {
    render(<PodsTable pods={PODS} {...warn(3)} />);
    expect(screen.getByTestId(`pod-warning-${A.name}`).textContent).toBe("BackOff ×3");
  });

  it("hideable through the column state like every other column", () => {
    const state: Record<string, unknown> = { columns: { hidden: ["warning"] } };
    render(<PodsTable pods={PODS} {...warn(1)} {...state} />);
    expect(headerTexts()).not.toContain("Warning");
    expect(screen.queryByTestId(`pod-warning-${A.name}`)).toBeNull();
  });
});

describe("PodsTable — reserved bulk slot (Pods bulk lives inside PodsTable)", () => {
  const bulk: BulkConfig = {
    clusterId: "c1",
    access: { get: vi.fn(async () => "allowed" as const), clear: vi.fn() } as RowAccess,
    ops: { prepare: vi.fn(), execute: vi.fn() } as unknown as BulkConfig["ops"],
    threshold: 10,
    hiddenRows: "unselect",
  };

  it("nothing selected: the slot shows the hint, there is no bulk-bar", () => {
    render(<PodsTable pods={PODS} bulk={bulk} />);
    const slot = screen.getByTestId("bulk-slot");
    expect(slot.textContent).toContain("Select rows for bulk actions");
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
  });

  it("a row checked: the bar mounts INSIDE the same slot; Clear returns to the hint", () => {
    render(<PodsTable pods={PODS} bulk={bulk} />);
    const slot = screen.getByTestId("bulk-slot");
    fireEvent.click(screen.getAllByTestId("bulk-select-row")[0]);
    expect(screen.getByTestId("bulk-slot")).toBe(slot);
    expect(within(slot).getByTestId("bulk-bar")).toBeTruthy();
    fireEvent.click(screen.getByTestId("bulk-clear"));
    expect(slot.textContent).toContain("Select rows for bulk actions");
  });

  it("guard: without `bulk` there is no slot", () => {
    render(<PodsTable pods={PODS} />);
    expect(screen.queryByTestId("bulk-slot")).toBeNull();
  });
});

describe("PodsTable — exactly one Actions header", () => {
  const access: RowAccess = { get: async () => "allowed", clear: () => undefined };
  const rowMenu = {
    clusterId: "c1",
    access,
    hover: "always",
    onAction: vi.fn(),
    pod: { safeCluster: false, onAction: vi.fn() },
  } as unknown as RowMenuConfig;

  it("Logs column + row menu together: one Actions <th>, Logs button and ⋯ share one cell", () => {
    render(<PodsTable pods={PODS} onOpenLogs={() => undefined} rowMenu={rowMenu} />);
    expect(screen.getAllByRole("columnheader", { name: "Actions" })).toHaveLength(1);
    const row = screen.getByTestId(`pod-row-${A.name}`);
    const logs = within(row).getByRole("button", { name: /^Logs for / });
    const menu = within(row).getByTestId("row-menu-trigger");
    expect(logs.closest("td")).toBe(menu.closest("td"));
  });

  it("guard: logs hidden and no menu → no Actions header at all", () => {
    const state: Record<string, unknown> = { columns: { hidden: ["logs"] } };
    render(<PodsTable pods={PODS} onOpenLogs={() => undefined} {...state} />);
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });

  it("guard: the menu still opens from its trigger", () => {
    render(<PodsTable pods={PODS} onOpenLogs={() => undefined} rowMenu={rowMenu} />);
    fireEvent.click(within(screen.getByTestId(`pod-row-${A.name}`)).getByTestId("row-menu-trigger"));
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(0);
  });
});
