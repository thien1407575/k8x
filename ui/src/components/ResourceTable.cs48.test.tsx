/**
 * CS-48 [red] — slice 48-1, design.md §3: `onRowAction` gets an additive 4th argument `allColumns`
 * (= the table's full column list, aligned 1:1 with `row.cells`). Today the Overview snapshot pairs the
 * priority-0 subset of columns with the full row, so a Certificate shows "Age: letsencrypt".
 * Fails today because the 4th argument is `undefined`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResourceTable, { type ListTableFn } from "./ResourceTable";
import type { ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_TABLES } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";
import type { RowAction } from "../lib/table/rowKeys";

const CERT = MOCK_TABLES["cert-manager.io/v1/certificates"];
const activity: Activity = {
  id: "a-cs48",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "cert-manager.io/v1/certificates",
  zone: "main",
  pinned: false,
  sessionId: null,
};
const list: ListTableFn = async (args: ListTableArgs) =>
  ({
    clusterId: args.clusterId,
    gvr: "cert-manager.io/v1/certificates",
    namespaced: true,
    namespace: args.namespace,
    columns: structuredClone(CERT.columns),
    rows: structuredClone(CERT.rows.filter((r) => r.namespace === "checkout")) as TableRow[],
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  }) satisfies ResourceTablePage;

type Fn = (a: RowAction, r: TableRow, columns?: readonly TableColumn[], allColumns?: readonly TableColumn[]) => void;

async function mount(fn: Fn) {
  render(<ResourceTable activity={activity} listTable={list} viewportHeight={600} onRowAction={fn} />);
  await waitFor(() => expect(screen.getAllByTestId("resource-row").length).toBeGreaterThan(0));
  return screen.getByTestId("resource-scroll");
}

describe("ResourceTable — onRowAction allColumns (4th arg, CS-48)", () => {
  it("click passes the FULL column list, 1:1 with row.cells (priority-1 columns included)", async () => {
    const fn = vi.fn<Fn>();
    await mount(fn);
    fireEvent.click(screen.getAllByText("checkout-api-tls")[0]!);
    expect(fn).toHaveBeenCalledTimes(1);
    const [, row, rendered, all] = fn.mock.calls[0]!;
    expect(all).toBeDefined();
    expect(all!.map((c) => c.name)).toEqual(CERT.columns.map((c) => c.name));
    expect(all!.length).toBe(row.cells.length);
    // the Overview pairing the snapshot will use: Issuer is "letsencrypt", Age is "2h"
    const byName = Object.fromEntries(all!.map((c, i) => [c.name, row.cells[i]]));
    expect(byName["Issuer"]).toBe("letsencrypt");
    expect(byName["Age"]).toBe("2h");
    // the 3rd argument keeps its CS-21 meaning: the rendered subset, narrower than the full list
    expect(rendered!.length).toBeLessThan(all!.length);
  });

  it("Enter and y also carry the 4th argument", async () => {
    const fn = vi.fn<Fn>();
    const grid = await mount(fn);
    fireEvent.click(screen.getAllByText("checkout-tls")[0]!);
    grid.focus();
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.keyDown(grid, { key: "y" });
    for (const call of fn.mock.calls) expect(call[3]?.map((c) => c.name)).toEqual(CERT.columns.map((c) => c.name));
  });
});
