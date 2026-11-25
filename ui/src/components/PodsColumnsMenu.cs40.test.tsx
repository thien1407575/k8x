/**
 * CS-40 acceptance tests (slice 40-2) — the Columns menu lists and toggles the
 * new `ports` / `logs` columns and the short CPU / MEM labels
 * (openspec/changes/cs-40-pod-columns-actions/design.md §3.3). RED until 40-2
 * (`POD_COLUMN_LABELS` has no `ports` / `logs`, long CPU / MEM labels).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PodsColumnsMenu from "./PodsColumnsMenu";
import type { PodColumnId, PodColumnState } from "../lib/table/podColumns";

const AVAILABLE = ["status", "ready", "restarts", "cpu", "mem", "ports", "node", "ip", "age", "logs"] as unknown as PodColumnId[];

function open(columns: PodColumnState = {}) {
  const onChange = vi.fn();
  render(<PodsColumnsMenu columns={columns} available={AVAILABLE} onChange={onChange} />);
  fireEvent.click(screen.getByTestId("pods-columns-button"));
  return { onChange };
}

describe("PodsColumnsMenu — CS-40 columns", () => {
  it("lists every available column in table order with short labels", () => {
    open();
    const items = screen.getAllByRole("menuitemcheckbox");
    expect(items.map((i) => i.textContent)).toEqual([
      "Status",
      "Ready",
      "Restarts",
      "CPU",
      "MEM",
      "Ports",
      "Node",
      "IP",
      "Age",
      "Logs",
    ]);
    expect(items.every((i) => i.getAttribute("aria-checked") === "true")).toBe(true);
  });

  it("toggling Ports / Logs hides them (canonical order) and keeps the menu open", () => {
    const { onChange } = open();
    fireEvent.click(screen.getByTestId("pods-column-toggle-ports"));
    expect(onChange).toHaveBeenLastCalledWith({ hidden: ["ports"] });
    fireEvent.click(screen.getByTestId("pods-column-toggle-logs"));
    expect(onChange).toHaveBeenLastCalledWith({ hidden: ["logs"] });
    expect(screen.getByTestId("pods-columns-menu")).toBeTruthy();
  });

  it("a hidden ports column shows unchecked; toggling it back removes the hidden key", () => {
    const { onChange } = open({ hidden: ["ports"] } as unknown as PodColumnState);
    expect(screen.getByTestId("pods-column-toggle-ports").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByTestId("pods-column-toggle-ports"));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it("CPU / MEM are listed and toggleable even when no metrics exist (the menu only follows `available`)", () => {
    const { onChange } = open();
    fireEvent.click(screen.getByTestId("pods-column-toggle-cpu"));
    expect(onChange).toHaveBeenLastCalledWith({ hidden: ["cpu"] });
  });
});
