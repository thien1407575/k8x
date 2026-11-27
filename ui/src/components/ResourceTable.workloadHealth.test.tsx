/**
 * CS-47 47-3 (implementer-owned) — synthetic Health column on the five workload lists (design.md §7):
 * (a) Deployments list shows Degraded for 1/3 and a Warnings chip when only an event exists,
 * (b) a Pods list makes no events call and has no Health column,
 * (c) sort by Health puts Unavailable / Degraded first, (d) a failed events read leaves the list unchanged,
 * (e) the column is hidden by saved column prefs like any column.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import { saveColumnPrefs } from "../lib/layout/columnPrefs";
import type { Activity } from "../lib/shell/activity";

const listResourceTable = vi.fn();
vi.mock("../lib/api", async (orig) => ({
  ...(await orig<typeof import("../lib/api")>()),
  listResourceTable: (...a: unknown[]) => listResourceTable(...a),
}));

import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";

const col = (name: string): TableColumn => ({ name, type: "string", format: "", priority: 0, description: `${name} column` });
const row = (name: string, cells: Array<string | null>): TableRow => ({
  uid: `uid-${name}`,
  name,
  namespace: "shop",
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells,
});

const activityOf = (target: string): Activity => ({
  id: "a-1",
  kind: "resources",
  clusterId: "c1",
  namespace: "shop",
  target,
  zone: "main",
  pinned: false,
  sessionId: null,
});

const DEPLOYMENTS = (args: ListTableArgs): ResourceTablePage => ({
  clusterId: args.clusterId,
  gvr: "apps/v1/deployments",
  namespaced: true,
  namespace: "shop",
  columns: ["Name", "Ready", "Up-to-date", "Available", "Age"].map(col),
  rows: [
    row("api", ["api", "3/3", "3", "3", "5d"]),
    row("web", ["web", "1/3", "1", "1", "5d"]),
    row("db", ["db", "2/2", "2", "2", "5d"]),
    row("gone", ["gone", "0/2", "0", "0", "5d"]),
  ],
  continueToken: null,
  resourceVersion: "1",
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});

const PODS = (args: ListTableArgs): ResourceTablePage => ({
  ...DEPLOYMENTS(args),
  gvr: "v1/pods",
  columns: ["Name", "Ready", "Status", "Age"].map(col),
  rows: [row("p1", ["p1", "1/1", "Running", "1d"])],
});

const eventsPage = (rows: { namespace: string; cells: string[] }[]) => ({
  clusterId: "c1",
  gvr: "v1/events",
  namespaced: true,
  namespace: null,
  columns: [col("Object"), col("Reason")],
  rows: rows.map((r, i) => ({ uid: `ev-${i}`, name: `ev-${i}`, resourceVersion: null, createdAt: null, ...r })),
  continueToken: null,
  resourceVersion: null,
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});

const NOW = () => Date.parse("2026-11-13T12:00:00Z");

function mount(target: string, fn: (a: ListTableArgs) => ResourceTablePage) {
  const listTable = vi.fn<ListTableFn>(async (args) => fn(args));
  const discover = vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);
  render(<ResourceTable activity={activityOf(target)} listTable={listTable} discover={discover} viewportHeight={600} now={NOW} />);
  return { listTable };
}

const eventCalls = () => listResourceTable.mock.calls.filter((c) => (c[0] as { resource: string }).resource === "events");
const rowNames = () => screen.getAllByTestId("resource-row").map((r) => within(r).getAllByRole("cell")[0].textContent);
const headerNames = () => within(screen.getByTestId("resource-scroll")).getAllByRole("columnheader").map((h) => h.textContent);
const healthCell = (rowName: string) => {
  const i = headerNames().indexOf("Health");
  const tr = screen.getAllByTestId("resource-row").find((r) => within(r).getAllByRole("cell")[0].textContent === rowName);
  return tr === undefined ? null : within(tr).getAllByRole("cell")[i];
};

beforeEach(() => {
  listResourceTable.mockReset();
  // In-memory prefs store (the Node test runtime has no usable localStorage).
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("ResourceTable Health column (CS-47 47-3)", () => {
  it("(a) 1/3 is Degraded; a Healthy row with only an event reads Warnings; icon + text, not colour alone", async () => {
    listResourceTable.mockResolvedValue(eventsPage([{ namespace: "shop", cells: ["deployment/db", "FailedCreate"] }]));
    mount("apps/v1/deployments", DEPLOYMENTS);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(4));
    await waitFor(() => expect(healthCell("db")?.textContent).toContain("Warnings"));
    expect(healthCell("web")?.textContent).toContain("Degraded");
    expect(healthCell("api")?.textContent).toContain("Healthy");
    expect(healthCell("gone")?.textContent).toContain("Unavailable");
    expect(healthCell("web")?.querySelector("svg")).not.toBeNull();
    expect(healthCell("db")?.querySelector("[data-tone='warn']")).not.toBeNull();
    // One bounded, field-selected events read for the whole list.
    expect(eventCalls()).toHaveLength(1);
    expect(eventCalls()[0][0]).toMatchObject({ resource: "events", fieldSelector: "type=Warning", limit: 500, clusterId: "c1" });
  });

  it("(b) a Pods list makes no events call and has no Health column", async () => {
    mount("v1/pods", PODS);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(1));
    expect(headerNames()).not.toContain("Health");
    expect(eventCalls()).toHaveLength(0);
  });

  it("(c) sorting by Health puts Unavailable and Degraded before Healthy", async () => {
    listResourceTable.mockResolvedValue(eventsPage([]));
    mount("apps/v1/deployments", DEPLOYMENTS);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(4));
    const i = headerNames().indexOf("Health");
    expect(i).toBeGreaterThanOrEqual(0);
    fireEvent.click(screen.getByTestId(`resource-colsort-${i}`));
    expect(rowNames()).toEqual(["gone", "web", "api", "db"]);
    fireEvent.click(screen.getByTestId(`resource-colsort-${i}`));
    expect(rowNames()).toEqual(["api", "db", "web", "gone"]);
  });

  it("(d) a failed events read leaves the list unchanged: no banner, rows and Ready-based health stay", async () => {
    listResourceTable.mockRejectedValue(new Error("boom"));
    mount("apps/v1/deployments", DEPLOYMENTS);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(4));
    await waitFor(() => expect(eventCalls().length).toBeGreaterThan(0));
    expect(healthCell("web")?.textContent).toContain("Degraded");
    expect(healthCell("db")?.textContent).toContain("Healthy");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("(e) the column is hidden by saved column prefs like any column", async () => {
    saveColumnPrefs("apps/v1/deployments", { visible: ["Name", "Ready", "Age"], order: [] });
    listResourceTable.mockResolvedValue(eventsPage([]));
    mount("apps/v1/deployments", DEPLOYMENTS);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(4));
    expect(headerNames()).toEqual(["Name", "Ready", "Age"]);
  });

  it("(g) auto-paged next pages do not refetch events: one read for the list view", async () => {
    listResourceTable.mockResolvedValue(eventsPage([]));
    mount("apps/v1/deployments", (args) =>
      args.continueToken === null
        ? { ...DEPLOYMENTS(args), continueToken: "t1" }
        : { ...DEPLOYMENTS(args), rows: [row("zed", ["zed", "1/1", "1", "1", "1d"])], continueToken: null },
    );
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(5));
    expect(healthCell("zed")?.textContent).toContain("Healthy");
    expect(eventCalls()).toHaveLength(1);
  });

  it("(f) default order puts Health before Age", async () => {
    listResourceTable.mockResolvedValue(eventsPage([]));
    mount("apps/v1/deployments", DEPLOYMENTS);
    await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(4));
    const names = headerNames();
    expect(names.indexOf("Health")).toBe(names.indexOf("Age") - 1);
  });
});
