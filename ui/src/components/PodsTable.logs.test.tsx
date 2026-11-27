/**
 * CS-15 acceptance tests — PodsTable logs entry point (`onOpenLogs`)
 * (openspec/changes/cs-15-logs-viewer/design.md §"Entry point").
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

const PODS = MOCK_PODS.slice(0, 3);

describe("PodsTable — logs entry point (CS-15)", () => {
  it("without onOpenLogs the table is unchanged (no Actions column, no Logs buttons)", () => {
    render(<PodsTable pods={PODS} />);
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /^Logs for / })).toHaveLength(0);
  });

  it("with onOpenLogs every row has a labelled Logs button that reports its pod", () => {
    const onOpenLogs = vi.fn();
    render(<PodsTable pods={PODS} onOpenLogs={onOpenLogs} />);
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: /^Logs for / });
    expect(buttons).toHaveLength(PODS.length);
    const target = screen.getByRole("button", { name: `Logs for ${PODS[1].name}` });
    expect(target.getAttribute("type")).toBe("button");
    expect(target.textContent).toBe("");
    expect(target.querySelector('svg[data-icon="logs"]')).not.toBeNull();
    fireEvent.click(target);
    expect(onOpenLogs).toHaveBeenCalledTimes(1);
    expect(onOpenLogs.mock.calls[0][0]).toMatchObject({ name: PODS[1].name, namespace: PODS[1].namespace });
  });

  it("the button sits in the last cell of its row", () => {
    render(<PodsTable pods={PODS} onOpenLogs={() => undefined} />);
    const row = screen.getByText(PODS[0].name).closest("tr");
    if (row === null) throw new Error("row not found");
    const cells = within(row).getAllByRole("cell");
    expect(within(cells[cells.length - 1]).getByRole("button", { name: `Logs for ${PODS[0].name}` })).toBeTruthy();
  });
});
