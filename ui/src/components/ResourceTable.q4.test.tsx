/**
 * cs-ui-q4 q4-5 [red] — list defects 4 and 5 on the generic table (class-token contract; jsdom has no layout).
 * - the scroll wrapper can shrink inside its flex parent (`min-w-0`), the table sizes to its content (`w-max`,
 *   never `w-full`): a two-column Namespaces table no longer stretches Name to 605px and a wide table scrolls
 *   inside its own wrapper instead of being clipped by an ancestor;
 * - Name comes before Namespace (Pods already does); the Namespace cell never wraps (PVC namespace);
 * - one body-row height with Pods (guard: both set 30px inline; the Pods action-cell padding is in PodsTable.q4);
 * - an unavailable metric renders the empty glyph, the reason lives in the title (no parenthesised sentence).
 * Harness = ResourceTable.refresh.test.tsx. Planner-owned, READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn, type ResourceExtraColumns } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import { EMPTY_GLYPH } from "../lib/table/emptyGlyph";
import type { Activity } from "../lib/shell/activity";

afterEach(cleanup);

const activity: Activity = {
  id: "a-q4",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "*",
  target: "v1/persistentvolumeclaims",
  zone: "main",
  pinned: false,
  sessionId: null,
};
const col = (name: string, type: string): TableColumn => ({ name, type, format: "", priority: 0, description: name });
const COLUMNS = [col("Name", "string"), col("Status", "string"), col("Age", "string")];
const NAMESPACE = "payments-reconciliation-staging";
const row = (name: string): TableRow => ({
  uid: `uid-${name}`,
  name,
  namespace: NAMESPACE,
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, "Bound", "12d"],
});
const page = (args: ListTableArgs): ResourceTablePage => ({
  clusterId: args.clusterId,
  gvr: "v1/persistentvolumeclaims",
  namespaced: true,
  namespace: null,
  columns: structuredClone(COLUMNS),
  rows: [row("data-0"), row("data-1")],
  continueToken: null,
  resourceVersion: "1",
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});
const NOW = () => Date.parse("2026-11-13T12:00:00Z");
const tokens = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);

async function mount(extraColumns?: ResourceExtraColumns) {
  const listTable = vi.fn<ListTableFn>(async (args) => page(args));
  const discover = vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);
  const props = extraColumns === undefined ? {} : { extraColumns };
  render(<ResourceTable activity={activity} listTable={listTable} discover={discover} viewportHeight={600} now={NOW} {...props} />);
  await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(2));
}

describe("ResourceTable — sizing (defects 4, 5)", () => {
  it("the scroll wrapper has min-w-0 and the table is w-max, not w-full", async () => {
    await mount();
    const scroll = screen.getByTestId("resource-scroll");
    expect(tokens(scroll)).toContain("min-w-0");
    expect(tokens(scroll)).toContain("overflow-auto");
    const table = within(scroll).getByRole("table");
    expect(tokens(table)).toContain("w-max");
    expect(tokens(table)).not.toContain("w-full");
  });

  it("guard: rows keep the same 30px inline height as the compact Pods rows", async () => {
    await mount();
    for (const r of screen.getAllByTestId("resource-row")) expect((r as HTMLElement).style.height).toBe("30px");
  });
});

describe("ResourceTable — column order and wrapping (defect 5)", () => {
  it("all-namespaces: Name comes before Namespace in header and cells", async () => {
    await mount();
    const names = within(screen.getByTestId("resource-scroll")).getAllByRole("columnheader").map((h) => h.textContent);
    expect(names.indexOf("Name")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("Namespace")).toBeGreaterThan(names.indexOf("Name"));
    const cells = within(screen.getAllByTestId("resource-row")[0]).getAllByRole("cell");
    const nsIx = cells.findIndex((c) => c.textContent === NAMESPACE);
    const nameIx = cells.findIndex((c) => c.textContent === "data-0");
    expect(nameIx).toBeGreaterThanOrEqual(0);
    expect(nsIx).toBeGreaterThan(nameIx);
  });

  it("the Namespace cell never wraps and exposes the full text on hover", async () => {
    await mount();
    const cells = within(screen.getAllByTestId("resource-row")[0]).getAllByRole("cell");
    const cell = cells.find((c) => c.textContent === NAMESPACE) as HTMLElement;
    expect(tokens(cell)).toContain("whitespace-nowrap");
    expect(cell.getAttribute("title") ?? cell.firstElementChild?.getAttribute("title")).toBe(NAMESPACE);
  });
});

describe("ResourceTable — unavailable metric (defect 5)", () => {
  const REASON = "metrics-server not available";
  const extra = {
    headers: [{ id: "cpu", label: "CPU", title: "Current CPU usage · source: metrics-server", sortable: true }],
    cell: () => ({ text: EMPTY_GLYPH, title: REASON }),
    sortValue: () => null,
    bar: () => ({ kind: "na", label: "N/A", reason: REASON }),
  } as unknown as ResourceExtraColumns;

  it("shows the empty glyph with the reason in the title; no parenthesised sentence in the cell", async () => {
    await mount(extra);
    const cpu = within(screen.getAllByTestId("resource-row")[0]).getAllByRole("cell").at(-1) as HTMLElement;
    const visible = Array.from(cpu.querySelectorAll("*"))
      .filter((e) => !tokens(e).includes("sr-only"))
      .map((e) => (e.children.length === 0 ? e.textContent : ""))
      .join("");
    expect(visible).toBe(EMPTY_GLYPH);
    expect(cpu.innerHTML).not.toContain("(");
    expect(cpu.querySelector(`[title="${REASON}"]`) ?? (cpu.getAttribute("title") === REASON ? cpu : null)).not.toBeNull();
  });
});
