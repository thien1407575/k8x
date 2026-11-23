/**
 * CS-29a slice 29-4 acceptance tests (RED, planner-written, READ-ONLY for the
 * implementer) — optional extra (usage) columns of the generic `ResourceTable`
 * (Nodes table). Contract (design.md §TypeScript + tasks.md "Contract (29-4)"):
 *
 * - new OPTIONAL prop `extraColumns?: ResourceExtraColumns` (type in
 *   `lib/metrics/nodeUsage.ts`; absent => the CS-13a-2 table is unchanged);
 * - one `<th scope="col" title={header.title}>` per `headers` entry, appended
 *   AFTER the server-printed columns; `sortable` headers wrap their label in
 *   `<button type="button" data-testid="resource-sort-<id>">` (header text
 *   content stays the label) and the `<th>` carries `aria-sort`
 *   (`none` | `ascending` | `descending`); non-sortable headers have neither;
 * - per row one `<td data-testid="resource-extra-<id>" title={cell.title}>`
 *   per header, text = `cell(row, id).text` (text only, never HTML);
 * - header click cycles asc -> desc -> off on that column, a click on another
 *   column starts ascending on it; sort is LOCAL (no new request), numeric on
 *   `sortValue`, `null` last in BOTH directions, ties keep server order;
 * - `initialSort` opens the table already sorted (view.topNodes: CPU desc);
 * - `banner` (string) renders ONE `data-testid="resource-extra-banner"`
 *   (`role="status"`) before the grid; absent/null => nothing.
 *
 * The extra-column callbacks are plain fakes here (not `nodeUsageCell`), so
 * this file pins the COMPONENT only. Harness = ResourceTable.numeric.test.tsx.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import type { ResourceExtraColumns } from "../lib/metrics/nodeUsage";
import type { Activity } from "../lib/shell/activity";

const activity: Activity = {
  id: "a-9",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "*",
  target: "v1/nodes",
  zone: "main",
  pinned: false,
  sessionId: null,
};

const col = (name: string): TableColumn => ({ name, type: "string", format: "", priority: 0, description: `${name} column` });
const COLUMNS = ["Name", "Status", "Roles", "Age", "Version"].map(col);
const NAMES = ["node-a", "node-b", "node-c", "node-d", "node-e"];

const row = (name: string): TableRow => ({
  uid: `uid-${name}`,
  name,
  namespace: null,
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, "Ready", "worker", "12d", "v1.31.0"],
});

function page(args: ListTableArgs): ResourceTablePage {
  return {
    clusterId: args.clusterId,
    gvr: "v1/nodes",
    namespaced: false,
    namespace: null,
    columns: structuredClone(COLUMNS),
    rows: NAMES.map(row),
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  };
}

/** Fake raw values: a/b/c/d/e. `null` = missing. d and e tie on cpu; b and e tie (null) on mem. */
const CPU: Record<string, number | null> = { "node-a": 300, "node-b": 1500, "node-c": null, "node-d": 900, "node-e": 900 };
const MEM: Record<string, number | null> = { "node-a": 100, "node-b": null, "node-c": 500, "node-d": 200, "node-e": null };

function extra(overrides: Partial<ResourceExtraColumns> = {}): ResourceExtraColumns {
  return {
    headers: [
      { id: "cpu", label: "CPU (metrics-server)", title: "Current CPU usage · source: metrics-server", sortable: true },
      { id: "mem", label: "MEM (metrics-server)", title: "Current memory working set · source: metrics-server", sortable: true },
      { id: "note", label: "Note", title: "static note", sortable: false },
    ],
    cell: (r, id) => {
      const v = id === "cpu" ? CPU[r.name] : id === "mem" ? MEM[r.name] : null;
      return { text: id === "note" ? "n" : v === null || v === undefined ? "—" : String(v), title: `${id}:${r.name}` };
    },
    sortValue: (r, id) => (id === "cpu" ? (CPU[r.name] ?? null) : id === "mem" ? (MEM[r.name] ?? null) : null),
    ...overrides,
  };
}

const NOW = () => Date.parse("2026-11-13T12:00:00Z");

async function mount(extraColumns?: ResourceExtraColumns) {
  const listTable = vi.fn<ListTableFn>(async (args) => page(args));
  const discover = vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);
  // Spread: `extraColumns` is the NEW prop (slice 29-4 adds it to ResourceTableProps);
  // a JSX spread keeps this file compiling against the not-yet-extended props.
  const props = extraColumns === undefined ? {} : { extraColumns };
  const view = render(<ResourceTable activity={activity} listTable={listTable} discover={discover} viewportHeight={600} now={NOW} {...props} />);
  await waitFor(() => expect(screen.getAllByTestId("resource-row")).toHaveLength(NAMES.length));
  return { listTable, view };
}

const headers = () => within(screen.getByTestId("resource-scroll")).getAllByRole("columnheader");
const headerTexts = () => headers().map((h) => h.textContent ?? "");
const th = (label: string) => {
  const h = headers().find((x) => x.textContent === label);
  if (!h) throw new Error(`no header ${label}`);
  return h;
};
const order = () => screen.getAllByTestId("resource-row").map((r) => within(r).getAllByRole("cell")[0].textContent);
const SERVER_ORDER = NAMES;

describe("ResourceTable extra columns — presence", () => {
  it("absent → the server columns only, no sort buttons, no extra cells, no banner", async () => {
    await mount();
    expect(headerTexts()).toEqual(["Name", "Status", "Roles", "Age", "Version"]);
    expect(screen.queryAllByTestId(/^resource-sort-/)).toHaveLength(0);
    expect(screen.queryAllByTestId(/^resource-extra-/)).toHaveLength(0);
    expect(order()).toEqual(SERVER_ORDER);
  });

  it("given → headers appended after the server columns, each with its title", async () => {
    await mount(extra());
    expect(headerTexts()).toEqual([
      "Name",
      "Status",
      "Roles",
      "Age",
      "Version",
      "CPU (metrics-server)",
      "MEM (metrics-server)",
      "Note",
    ]);
    expect(th("CPU (metrics-server)").getAttribute("title")).toBe("Current CPU usage · source: metrics-server");
    expect(th("MEM (metrics-server)").getAttribute("title")).toBe("Current memory working set · source: metrics-server");
    expect(th("Note").getAttribute("title")).toBe("static note");
  });

  it("every row has one cell per header; cell text and title come from cell(row, id)", async () => {
    await mount(extra());
    for (const r of screen.getAllByTestId("resource-row")) {
      expect(within(r).getAllByRole("cell")).toHaveLength(headers().length);
    }
    const nodeB = screen.getAllByTestId("resource-row")[1];
    const cpu = within(nodeB).getByTestId("resource-extra-cpu");
    expect(cpu.textContent).toBe("1500");
    expect(cpu.getAttribute("title")).toBe("cpu:node-b");
    // a missing value is the cell's `—`, never 0
    const mem = within(nodeB).getByTestId("resource-extra-mem");
    expect(mem.textContent).toBe("—");
    expect(mem.getAttribute("title")).toBe("mem:node-b");
    expect(screen.getAllByTestId("resource-extra-cpu")).toHaveLength(NAMES.length);
  });

  it("extra headers stay last when the Wide toggle changes the server columns", async () => {
    await mount(extra());
    fireEvent.click(screen.getByTestId("resource-wide"));
    const texts = headerTexts();
    expect(texts.slice(-3)).toEqual(["CPU (metrics-server)", "MEM (metrics-server)", "Note"]);
  });

  it("cell text and title are inert (text only, never HTML)", async () => {
    await mount(
      extra({ cell: () => ({ text: "<b>x</b>", title: "<img src=x onerror=alert(1)>" }) }),
    );
    const scroll = screen.getByTestId("resource-scroll");
    expect(scroll.querySelector("b")).toBeNull();
    expect(scroll.querySelector("img")).toBeNull();
    const cell = screen.getAllByTestId("resource-extra-cpu")[0];
    expect(cell.textContent).toBe("<b>x</b>");
    expect(cell.getAttribute("title")).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("ResourceTable extra columns — header sort", () => {
  it("sortable headers are buttons (label unchanged) with aria-sort=none; others stay plain", async () => {
    await mount(extra());
    for (const id of ["cpu", "mem"]) {
      const button = screen.getByTestId(`resource-sort-${id}`);
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("type")).toBe("button");
    }
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("none");
    expect(th("MEM (metrics-server)").getAttribute("aria-sort")).toBe("none");
    expect(th("Note").querySelector("button")).toBeNull();
    expect(th("Note").hasAttribute("aria-sort")).toBe(false);
    // Superseded by CS-35 (35-2): server columns now carry the shared 3-state header sort.
    expect(th("Name").querySelector("button")).not.toBeNull();
    expect(th("Name").getAttribute("aria-sort")).toBe("none");
    expect(order()).toEqual(SERVER_ORDER);
  });

  it("cpu: click cycles ascending → descending → off; missing last in both, ties keep server order", async () => {
    await mount(extra());
    const click = () => fireEvent.click(screen.getByTestId("resource-sort-cpu"));

    click();
    expect(order()).toEqual(["node-a", "node-d", "node-e", "node-b", "node-c"]);
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("ascending");

    click();
    expect(order()).toEqual(["node-b", "node-d", "node-e", "node-a", "node-c"]);
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("descending");

    click();
    expect(order()).toEqual(SERVER_ORDER);
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("none");
  });

  it("clicking the other column starts ascending on it and resets the first", async () => {
    await mount(extra());
    fireEvent.click(screen.getByTestId("resource-sort-cpu"));
    fireEvent.click(screen.getByTestId("resource-sort-mem"));
    expect(order()).toEqual(["node-a", "node-d", "node-c", "node-b", "node-e"]);
    expect(th("MEM (metrics-server)").getAttribute("aria-sort")).toBe("ascending");
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("none");

    fireEvent.click(screen.getByTestId("resource-sort-mem"));
    expect(order()).toEqual(["node-c", "node-d", "node-a", "node-b", "node-e"]);
    expect(th("MEM (metrics-server)").getAttribute("aria-sort")).toBe("descending");
  });

  it("sorting is local: no extra list request", async () => {
    const { listTable } = await mount(extra());
    expect(listTable).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("resource-sort-cpu"));
    fireEvent.click(screen.getByTestId("resource-sort-cpu"));
    expect(listTable).toHaveBeenCalledTimes(1);
  });

  it("the sort uses sortValue (raw numbers), not the cell text", async () => {
    // text is reversed relative to the numeric value: a sort on text would flip the order
    await mount(
      extra({
        cell: (r) => ({ text: `v${(NAMES.length - NAMES.indexOf(r.name)).toString()}`, title: "t" }),
      }),
    );
    fireEvent.click(screen.getByTestId("resource-sort-cpu"));
    expect(order()).toEqual(["node-a", "node-d", "node-e", "node-b", "node-c"]);
  });
});

describe("ResourceTable extra columns — initialSort (view.topNodes opens CPU desc)", () => {
  it("opens already sorted, aria-sort descending, without a click", async () => {
    await mount(extra({ initialSort: { id: "cpu", dir: "desc" } }));
    expect(order()).toEqual(["node-b", "node-d", "node-e", "node-a", "node-c"]);
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("descending");
    expect(th("MEM (metrics-server)").getAttribute("aria-sort")).toBe("none");
  });

  it("the next click on that header turns the sort off (desc → off)", async () => {
    await mount(extra({ initialSort: { id: "cpu", dir: "desc" } }));
    fireEvent.click(screen.getByTestId("resource-sort-cpu"));
    expect(order()).toEqual(SERVER_ORDER);
    expect(th("CPU (metrics-server)").getAttribute("aria-sort")).toBe("none");
  });
});

describe("ResourceTable extra columns — banner (whole list unavailable)", () => {
  const BANNER = "metrics unavailable: metrics-server not available — install it to see usage";

  it("a banner string renders one status line before the grid; rows stay listed", async () => {
    await mount(extra({ banner: BANNER }));
    const banner = screen.getByTestId("resource-extra-banner");
    expect(banner.textContent).toBe(BANNER);
    expect(banner.getAttribute("role")).toBe("status");
    expect(screen.getAllByTestId("resource-extra-banner")).toHaveLength(1);
    const grid = screen.getByTestId("resource-scroll");
    expect(banner.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByTestId("resource-row")).toHaveLength(NAMES.length);
  });

  it("null or absent banner → no banner element", async () => {
    await mount(extra({ banner: null }));
    expect(screen.queryByTestId("resource-extra-banner")).toBeNull();
  });

  it("banner text is inert", async () => {
    await mount(extra({ banner: "<img src=x onerror=alert(1)>" }));
    expect(screen.getByTestId("resource-extra-banner").querySelector("img")).toBeNull();
    expect(screen.getByTestId("resource-extra-banner").textContent).toBe("<img src=x onerror=alert(1)>");
  });
});
