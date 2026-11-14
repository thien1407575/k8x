/**
 * cs-ui-q2 (folded into CS-06b-2c-2) acceptance — generic server table: a
 * column whose OpenAPI `type` is `integer` or `number` is right-aligned in
 * header AND cells (class `text-right`); every other column stays left
 * (design.md §Numeric columns). Harness = ResourceTable.test.tsx (injected
 * fakes, no network).
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";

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

const col = (name: string, type: string): TableColumn => ({ name, type, format: "", priority: 0, description: `${name} column` });
const row = (name: string, cells: Array<string | null>): TableRow => ({
  uid: `uid-${name}`,
  name,
  namespace: "checkout",
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells,
});

const COLUMNS = [col("Name", "string"), col("Replicas", "integer"), col("Load", "number"), col("Age", "string"), col("Mystery", "")];

function page(args: ListTableArgs): ResourceTablePage {
  return {
    clusterId: args.clusterId,
    gvr: "apps/v1/deployments",
    namespaced: true,
    namespace: "checkout",
    columns: structuredClone(COLUMNS),
    rows: [row("api", ["api", "3", "0.75", "12d", "x"]), row("web", ["web", "10", "1.5", "3d", "y"])],
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  };
}

describe("ResourceTable numeric columns (cs-ui-q2)", () => {
  it("integer/number columns are right-aligned in header and cells; string/unknown stay left", async () => {
    const listTable = vi.fn<ListTableFn>(async (args) => page(args));
    const discover = vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);
    render(<ResourceTable activity={activity} listTable={listTable} discover={discover} viewportHeight={600} now={() => Date.parse("2026-11-13T12:00:00Z")} />);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(2));

    const scroll = screen.getByTestId("resource-scroll");
    const headers = within(scroll).getAllByRole("columnheader");
    const rows = screen.getAllByTestId("resource-row");
    const alignOf = (name: string) => {
      const i = headers.findIndex((h) => h.textContent === name);
      expect(i, name).toBeGreaterThanOrEqual(0);
      return [headers[i].classList.contains("text-right"), ...rows.map((r) => within(r).getAllByRole("cell")[i].classList.contains("text-right"))];
    };
    expect(alignOf("Replicas")).toEqual([true, true, true]);
    expect(alignOf("Load")).toEqual([true, true, true]);
    expect(alignOf("Name")).toEqual([false, false, false]);
    expect(alignOf("Age")).toEqual([false, false, false]);
    expect(alignOf("Mystery")).toEqual([false, false, false]);
  });
});
