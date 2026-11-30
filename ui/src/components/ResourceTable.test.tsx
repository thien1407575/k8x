/**
 * CS-13a-2 acceptance — ResourceTable (generic server-side table view)
 * (openspec/changes/cs-13a-2-generic-table/design.md §ResourceTable; contract
 * in the header of ./ResourceTable.tsx; ui-shell §5.3/§7/§9, UXR-10/19/28).
 *
 * `listTable` / `discover` are injected fakes (no vi.mock, no network).
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, IpcError, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY, MOCK_TABLES } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";

const EVIL = '<img src=x onerror="alert(1)">';
const DEPLOY_FIXTURE = MOCK_TABLES["apps/v1/deployments"];
const NOW = Date.parse("2026-11-13T12:00:00Z");

const activity = (over: Partial<Activity> = {}): Activity => ({
  id: "a-7",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
  ...over,
});

const col = (name: string, priority = 0, description = `${name} column`): TableColumn => ({
  name,
  type: "string",
  format: "",
  priority,
  description,
});
const row = (name: string, namespace: string | null, cells: Array<string | null>): TableRow => ({
  uid: `uid-${namespace ?? ""}-${name}`,
  name,
  namespace,
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells,
});
const manyRows = (n: number, prefix = "r") =>
  Array.from({ length: n }, (_, i) => row(`${prefix}-${i}`, "checkout", [`${prefix}-${i}`, "1/1"]));

function pageFor(args: ListTableArgs, over: Partial<ResourceTablePage> = {}): ResourceTablePage {
  return {
    clusterId: args.clusterId,
    gvr: args.group === "" ? `${args.version}/${args.resource}` : `${args.group}/${args.version}/${args.resource}`,
    namespaced: true,
    namespace: args.allNamespaces ? null : args.namespace,
    columns: structuredClone(DEPLOY_FIXTURE.columns),
    rows: [],
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
    ...over,
  };
}

/** Auto-resolving fake server paging `rows` with `p-<offset>` tokens. */
function server(rows: TableRow[], over: Partial<ResourceTablePage> = {}) {
  return vi.fn<ListTableFn>(async (args) => {
    const offset = args.continueToken === null ? 0 : Number(args.continueToken.slice(2));
    const limit = args.limit ?? 500;
    const slice = rows.slice(offset, offset + limit);
    const rest = rows.length - offset - slice.length;
    return pageFor(args, {
      rows: structuredClone(slice),
      continueToken: rest > 0 ? `p-${offset + limit}` : null,
      remainingItemCount: rest > 0 ? rest : null,
      ...over,
    });
  });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Manually controlled fake: every call waits for the test. */
function controlled() {
  const calls: Array<{ args: ListTableArgs; d: ReturnType<typeof deferred<ResourceTablePage>> }> = [];
  const fn = vi.fn<ListTableFn>((args) => {
    const d = deferred<ResourceTablePage>();
    calls.push({ args, d });
    return d.promise;
  });
  return { fn, calls };
}

const discoverOk = () => vi.fn<DiscoverFn>(async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery);

function mount(listTable: ListTableFn, over: Partial<Activity> = {}, discover: DiscoverFn = discoverOk()) {
  return render(
    <ResourceTable
      activity={activity(over)}
      listTable={listTable}
      discover={discover}
      viewportHeight={600}
      now={() => NOW}
    />,
  );
}

const headers = () => within(screen.getByTestId("resource-scroll")).getAllByRole("columnheader").map((h) => h.textContent);
const rowsShown = () => screen.queryAllByTestId("resource-row");
const filterInput = () => screen.getByTestId("filter-input") as HTMLInputElement;
const applyFilter = (text: string) => {
  fireEvent.change(filterInput(), { target: { value: text } });
  fireEvent.keyDown(filterInput(), { key: "Enter" });
};

describe("ResourceTable — first page", () => {
  it("lists one page with server columns (priority 0), no discovery call, exact args", async () => {
    const list = server(DEPLOY_FIXTURE.rows.filter((r) => r.namespace === "checkout"));
    const discover = discoverOk();
    mount(list, {}, discover);
    expect(await screen.findByText("checkout-api")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0][0]).toEqual({
      clusterId: "prod-eu-west",
      group: "apps",
      version: "v1",
      resource: "deployments",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: null,
      fieldSelector: null,
      limit: 500,
      continueToken: null,
    });
    expect(discover).not.toHaveBeenCalled();
    // CS-47 integrity-ack: the synthetic Health column of workload lists sits before Age.
    expect(headers()).toEqual(["Name", "Ready", "Up-to-date", "Available", "Health", "Age"]);
    expect(screen.getByTestId("resource-title").textContent).toContain("Deployments");
    expect(screen.getByTestId("resource-scope").textContent).toBe("namespace: checkout");
    expect(screen.getByTestId("resource-count").textContent).toBe("2 rows");
    expect(screen.getByTestId("resource-freshness").textContent).toBe("updated 0s ago");
    expect(rowsShown()).toHaveLength(2);
  });

  it("shows a loading skeleton until the first page arrives", async () => {
    const c = controlled();
    mount(c.fn);
    expect(screen.getByTestId("resource-loading").getAttribute("aria-busy")).toBe("true");
    await act(async () => c.calls[0].d.resolve(pageFor(c.calls[0].args, { rows: manyRows(3) })));
    expect(screen.queryByTestId("resource-loading")).toBeNull();
    expect(rowsShown()).toHaveLength(3);
  });

  // cs-ui-q4 ruling R-q4-1 (design-review.md): Name leads, Namespace follows, as in the Pods table.
  it("all namespaces: Name then Namespace columns, scope label, allNamespaces arg", async () => {
    const list = server(DEPLOY_FIXTURE.rows);
    mount(list, { namespace: "*" });
    await screen.findByText("checkout-api");
    expect(list.mock.calls[0][0]).toMatchObject({ namespace: null, allNamespaces: true });
    expect(headers().slice(0, 2)).toEqual(["Name", "Namespace"]);
    expect(screen.getByTestId("resource-scope").textContent).toBe("all namespaces");
  });

  it("cluster-scoped kinds never show a Namespace column", async () => {
    const list = server(MOCK_TABLES["v1/nodes"].rows, { namespaced: false, namespace: null, columns: MOCK_TABLES["v1/nodes"].columns });
    mount(list, { namespace: "*", target: "v1/nodes" });
    await screen.findByText("node-eu-1a-1");
    expect(headers()).not.toContain("Namespace");
    expect(screen.getByTestId("resource-scope").textContent).toBe("cluster-scoped");
  });

  it("Wide toggles priority > 0 columns (kubectl -o wide)", async () => {
    mount(server(DEPLOY_FIXTURE.rows.filter((r) => r.namespace === "checkout")));
    await screen.findByText("checkout-api");
    const wide = screen.getByTestId("resource-wide");
    expect(wide.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(wide);
    expect(wide.getAttribute("aria-pressed")).toBe("true");
    expect(headers()).toEqual(["Name", "Ready", "Up-to-date", "Available", "Health", "Age", "Containers", "Images"]);
    expect(screen.getByText("acme/checkout:2.14.1")).toBeTruthy();
  });

  it("empty list → the §7 empty state naming resource and namespace", async () => {
    mount(server([]));
    expect((await screen.findByTestId("resource-empty")).textContent).toBe("No deployments in namespace checkout");
  });

  it("an invalid target renders an alert and makes zero requests", async () => {
    const list = server([]);
    mount(list, { target: "apps/v1/../secrets" });
    expect(screen.getByTestId("resource-invalid").textContent).toContain("Invalid resource type");
    await Promise.resolve();
    expect(list).not.toHaveBeenCalled();
  });
});

describe("ResourceTable — paging (UXR-10)", () => {
  it("auto-pages to 2 000 rows, then offers Load more (one page per click); DOM stays virtualized", async () => {
    const list = server(manyRows(2500));
    mount(list);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(4));
    const gate = await screen.findByTestId("resource-load-more");
    expect(gate.textContent).toContain("Showing 2000 rows — about 500 more");
    expect(list.mock.calls.map((c) => c[0].continueToken)).toEqual([null, "p-500", "p-1000", "p-1500"]);
    expect(rowsShown().length).toBeGreaterThan(0);
    expect(rowsShown().length).toBeLessThan(100);
    fireEvent.click(screen.getByTestId("resource-load-more-button"));
    await waitFor(() => expect(screen.getByTestId("resource-count").textContent).toBe("2500 rows"));
    expect(list).toHaveBeenCalledTimes(5);
    expect(list.mock.calls[4][0].continueToken).toBe("p-2000");
    expect(screen.queryByTestId("resource-load-more")).toBeNull();
  });

  it("keeps at most one request in flight", async () => {
    const c = controlled();
    mount(c.fn);
    expect(c.fn).toHaveBeenCalledTimes(1);
    await act(async () => c.calls[0].d.resolve(pageFor(c.calls[0].args, { rows: manyRows(500), continueToken: "p-500" })));
    expect(c.fn).toHaveBeenCalledTimes(2);
    expect(c.calls[1].args.continueToken).toBe("p-500");
    await act(async () => {
      await Promise.resolve();
    });
    expect(c.fn).toHaveBeenCalledTimes(2);
  });

  it("Refresh during auto-paging drops the late page of the old generation", async () => {
    const c = controlled();
    mount(c.fn);
    await act(async () =>
      c.calls[0].d.resolve(pageFor(c.calls[0].args, { rows: manyRows(500, "old"), continueToken: "p-500" })),
    );
    expect(c.fn).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId("resource-refresh"));
    expect(c.fn).toHaveBeenCalledTimes(3);
    expect(c.calls[2].args.continueToken).toBeNull();
    await act(async () => c.calls[1].d.resolve(pageFor(c.calls[1].args, { rows: [row("late-1", "checkout", ["late-1", "1/1"])] })));
    await act(async () => c.calls[2].d.resolve(pageFor(c.calls[2].args, { rows: [row("fresh-1", "checkout", ["fresh-1", "1/1"])] })));
    expect(screen.getByText("fresh-1")).toBeTruthy();
    expect(screen.queryByText("late-1")).toBeNull();
    expect(screen.getByTestId("resource-count").textContent).toBe("1 row");
  });

  it("410 on a later page keeps the rows and offers Reload (new first page)", async () => {
    let n = 0;
    const list = vi.fn<ListTableFn>(async (args) => {
      n += 1;
      if (n === 2) throw { kind: "k8s", code: 410, reason: "Expired", hint: "reload the table" } satisfies IpcError;
      return pageFor(args, { rows: manyRows(500), continueToken: n === 1 ? "p-500" : null });
    });
    mount(list);
    const err = await screen.findByTestId("resource-page-error");
    expect(err.textContent).toContain("The list changed while loading more rows");
    expect(err.textContent).toContain("reload the table");
    expect(screen.getByTestId("resource-count").textContent).toBe("500 rows");
    fireEvent.click(within(err).getByTestId("resource-reload"));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    expect(list.mock.calls[2][0].continueToken).toBeNull();
  });

  it("truncated rows / columns are announced", async () => {
    mount(server(manyRows(3), { truncatedRows: true, truncatedColumns: true }));
    expect((await screen.findByTestId("resource-truncated")).textContent).toBe("List truncated — showing the first 3 rows");
    expect(screen.getByTestId("resource-truncated-columns").textContent).toBe("Some columns were dropped (more than 32)");
  });
});

describe("ResourceTable — errors (§7)", () => {
  // Superseded by CS-35 (35-1, P18): a 403 offers no Retry; the header Refresh reloads.
  it("403 names the verb/resource and the hint; no Retry, Refresh reloads", async () => {
    let fail = true;
    const list = vi.fn<ListTableFn>(async (args) => {
      if (fail) throw { kind: "k8s", code: 403, reason: "Forbidden", hint: "RBAC: you cannot list deployments" } satisfies IpcError;
      return pageFor(args, { rows: manyRows(1) });
    });
    mount(list);
    const err = await screen.findByTestId("resource-error");
    expect(err.getAttribute("role")).toBe("alert");
    expect(err.textContent).toContain("Forbidden — cannot list deployments");
    expect(err.textContent).toContain("RBAC: you cannot list deployments");
    expect(screen.queryByTestId("resource-retry")).toBeNull();
    fail = false;
    fireEvent.click(screen.getByTestId("resource-refresh"));
    expect(await screen.findByText("r-0")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("resource type not found → Refresh resource list calls discover(id, true) once, then retries", async () => {
    let fail = true;
    const list = vi.fn<ListTableFn>(async (args) => {
      if (fail) {
        throw { kind: "k8s", code: 404, reason: "resource type not found", hint: "refresh the resource list" } satisfies IpcError;
      }
      return pageFor(args, { rows: manyRows(1) });
    });
    const discover = discoverOk();
    mount(list, {}, discover);
    const err = await screen.findByTestId("resource-error");
    expect(err.textContent).toContain("Resource type apps/v1/deployments not found");
    expect(discover).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(screen.getByTestId("resource-refresh-discovery"));
    expect(await screen.findByText("r-0")).toBeTruthy();
    expect(discover).toHaveBeenCalledTimes(1);
    expect(discover).toHaveBeenCalledWith("prod-eu-west", true);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("a server-rejected selector shows under the filter", async () => {
    const list = vi.fn<ListTableFn>(async (args) => {
      if (args.labelSelector !== null) {
        throw { kind: "k8s", code: 400, reason: "BadRequest", hint: "check the label selector syntax" } satisfies IpcError;
      }
      return pageFor(args, { rows: manyRows(2) });
    });
    mount(list);
    await screen.findByText("r-0");
    applyFilter("-l app=web");
    expect((await screen.findByTestId("filter-server-error")).textContent).toContain(
      "BadRequest — check the label selector syntax",
    );
  });

  it("a non-IpcError failure never shows its message", async () => {
    mount(vi.fn<ListTableFn>(async () => Promise.reject(new Error("SECRET-BODY"))));
    const err = await screen.findByTestId("resource-error");
    expect(err.textContent).toContain("request failed");
    expect(document.body.textContent).not.toContain("SECRET-BODY");
  });
});

describe("ResourceTable — filter `/`", () => {
  it("`/` focuses the filter labelled for the resource; local terms filter without a request", async () => {
    const list = server(DEPLOY_FIXTURE.rows.filter((r) => r.namespace === "checkout"));
    mount(list);
    await screen.findByText("checkout-api");
    fireEvent.keyDown(screen.getByTestId("resource-scroll"), { key: "/" });
    expect(document.activeElement).toBe(filterInput());
    expect(filterInput().getAttribute("aria-label")).toBe("Filter deployments");
    expect(screen.queryByTestId("copy-kubectl")).toBeNull();
    applyFilter("pay");
    expect(rowsShown()).toHaveLength(1);
    expect(screen.getByTestId("resource-count").textContent).toBe("1 of 2 rows");
    expect(list).toHaveBeenCalledTimes(1);
    applyFilter("zzz-nothing");
    expect(screen.getByTestId("resource-no-match").textContent).toBe("No rows match the filter");
  });

  it("server parts (-l, -n, -A) start a new first page with the selector", async () => {
    const list = server(manyRows(2));
    mount(list);
    await screen.findByText("r-0");
    applyFilter("-n payments -l tier=db");
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list.mock.calls[1][0]).toMatchObject({
      namespace: "payments",
      allNamespaces: false,
      labelSelector: "tier=db",
      continueToken: null,
    });
  });

  it("an unsupported plan is an error under the filter and makes no request", async () => {
    const list = server(manyRows(2));
    mount(list);
    await screen.findByText("r-0");
    applyFilter("--sort-by=.spec.nodeName");
    expect((await screen.findByTestId("resource-filter-error")).textContent).toContain(
      "--sort-by=.spec.nodeName is not supported for deployments",
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(rowsShown()).toHaveLength(2);
  });

  it("a column the table does not have is called out", async () => {
    mount(server(manyRows(2)));
    await screen.findByText("r-0");
    applyFilter("node:worker-2");
    expect(screen.getByTestId("resource-filter-note").textContent).toBe(
      "No column named node in this table — that condition matches nothing",
    );
  });

  it("Escape on the grid clears an applied filter", async () => {
    mount(server(manyRows(3)));
    await screen.findByText("r-0");
    applyFilter("r-1");
    expect(rowsShown()).toHaveLength(1);
    fireEvent.keyDown(screen.getByTestId("resource-scroll"), { key: "Escape" });
    expect(rowsShown()).toHaveLength(3);
    expect(filterInput().value).toBe("");
  });
});

describe("ResourceTable — selection, keys, refresh", () => {
  it("click selects, arrows move, action keys explain they are not available yet", async () => {
    mount(server(manyRows(3)));
    await screen.findByText("r-0");
    fireEvent.click(screen.getByText("r-1"));
    const grid = screen.getByTestId("resource-scroll");
    expect(document.activeElement).toBe(grid);
    const selected = () => rowsShown().filter((r) => r.getAttribute("aria-selected") === "true");
    expect(selected()).toHaveLength(1);
    expect(selected()[0].textContent).toContain("r-1");
    expect(grid.getAttribute("aria-activedescendant")).toBe(selected()[0].id);
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(selected()[0].textContent).toContain("r-2");
    fireEvent.keyDown(grid, { key: "d" });
    expect(screen.getByTestId("resource-row-hint").textContent).toBe("Describe (d) is not available yet");
  });

  it("`r` refreshes and keeps rows on screen while reloading", async () => {
    const c = controlled();
    mount(c.fn);
    await act(async () => c.calls[0].d.resolve(pageFor(c.calls[0].args, { rows: manyRows(2) })));
    fireEvent.keyDown(screen.getByTestId("resource-scroll"), { key: "r" });
    expect(c.fn).toHaveBeenCalledTimes(2);
    expect(c.calls[1].args.continueToken).toBeNull();
    expect(screen.queryByTestId("resource-loading")).toBeNull();
    expect(rowsShown()).toHaveLength(2);
  });

  it("`r` typed in the filter input does not refresh", async () => {
    const list = server(manyRows(2));
    mount(list);
    await screen.findByText("r-0");
    fireEvent.keyDown(filterInput(), { key: "r" });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("freshness follows the injected clock", async () => {
    let now = NOW;
    render(
      <ResourceTable activity={activity()} listTable={server(manyRows(1))} discover={discoverOk()} now={() => now} />,
    );
    await screen.findByText("r-0");
    now = NOW + 125_000;
    fireEvent.click(screen.getByTestId("resource-wide")); // any re-render
    expect(screen.getByTestId("resource-freshness").textContent).toBe("updated 2m ago");
  });
});

describe("ResourceTable — untrusted text (§9)", () => {
  it("renders hostile column names, cells and names as text only", async () => {
    const list = server([row(EVIL, "checkout", [EVIL, EVIL])], {
      columns: [col("Name"), col(EVIL, 0, EVIL)],
    });
    const { container } = mount(list);
    await waitFor(() => expect(rowsShown()).toHaveLength(1));
    expect(container.querySelector("img")).toBeNull();
    expect(headers()).toContain(EVIL);
    expect(within(rowsShown()[0]).getAllByText(EVIL).length).toBeGreaterThan(0);
  });
});
