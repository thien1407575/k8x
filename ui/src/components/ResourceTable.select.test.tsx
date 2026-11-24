/**
 * CS-16b acceptance — ResourceTable go-to select (header "Go-to select" of
 * ./ResourceTable.tsx; openspec/changes/cs-16b-resource-goto/design.md
 * §ResourceTable). Injected fake loader; CS-13a-2 tests stay untouched.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResourceTable, { type ListTableFn, type TableSelect } from "./ResourceTable";
import type { ListTableArgs, ResourceTablePage, TableRow } from "../lib/api";
import { MOCK_TABLES } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";
import { rowDomId } from "../lib/table/rowId";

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
const row = (name: string, namespace: string | null): TableRow => ({
  uid: `uid-${namespace ?? ""}-${name}`,
  name,
  namespace,
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, "1/1", "1", "1", "1d"],
});
const manyRows = (n: number) => Array.from({ length: n }, (_, i) => row(`r-${i}`, "checkout"));

function server(rows: TableRow[]) {
  return vi.fn<ListTableFn>(async (args: ListTableArgs) => {
    const offset = args.continueToken === null ? 0 : Number(args.continueToken.slice(2));
    const limit = args.limit ?? 500;
    const slice = rows.slice(offset, offset + limit);
    const rest = rows.length - offset - slice.length;
    const page: ResourceTablePage = {
      clusterId: args.clusterId,
      gvr: "apps/v1/deployments",
      namespaced: true,
      namespace: args.allNamespaces ? null : args.namespace,
      columns: structuredClone(DEPLOY_FIXTURE.columns),
      rows: structuredClone(slice),
      continueToken: rest > 0 ? `p-${offset + limit}` : null,
      resourceVersion: "1",
      remainingItemCount: rest > 0 ? rest : null,
      truncatedRows: false,
      truncatedColumns: false,
    };
    return page;
  });
}

function mount(list: ListTableFn, select: TableSelect | null | undefined, over: Partial<Activity> = {}) {
  const props = { listTable: list, viewportHeight: 600, now: () => NOW };
  const view = render(<ResourceTable activity={activity(over)} {...props} select={select} />);
  const rerender = (next: TableSelect | null) =>
    view.rerender(<ResourceTable activity={activity(over)} {...props} select={next} />);
  return { view, rerender };
}

// Superseded by CS-35 (35-1): row ids are stable (uid-based), no longer `resource-row-<index>`.
const rid = (name: string, namespace: string) => rowDomId("resource-row", `uid-${namespace}-${name}`);
const grid = () => screen.getByTestId("resource-scroll");
const selectedId = () => grid().getAttribute("aria-activedescendant");
const selectedName = () => {
  const id = selectedId();
  return id === null ? null : (document.getElementById(id)?.textContent ?? null);
};

describe("ResourceTable — go-to select (CS-16b)", () => {
  it("selects the named row on the first page and focuses the grid", async () => {
    mount(server([row("checkout-api", "checkout"), row("payments", "checkout")]), { namespace: "checkout", name: "payments", token: 1 });
    await waitFor(() => expect(selectedId()).toBe(rid("payments", "checkout")));
    expect(selectedName()).toContain("payments");
    expect(document.activeElement).toBe(grid());
    expect(screen.queryByTestId("resource-select-missing")).toBeNull();
  });

  it("selects a row that arrives on a later auto-page", async () => {
    mount(server(manyRows(1200)), { namespace: "checkout", name: "r-1100", token: 1 });
    await waitFor(() => expect(selectedId()).toBe(rid("r-1100", "checkout")));
  });

  it("says so when the row is not loaded, and selects it once Load more brings it", async () => {
    mount(server(manyRows(2300)), { namespace: "checkout", name: "r-2100", token: 1 });
    const missing = await screen.findByTestId("resource-select-missing");
    expect(missing.getAttribute("role")).toBe("status");
    expect(missing.textContent).toBe("r-2100 is not in the loaded rows");
    expect(selectedId()).toBeNull();
    fireEvent.click(screen.getByTestId("resource-load-more-button"));
    await waitFor(() => expect(selectedId()).toBe(rid("r-2100", "checkout")));
    expect(screen.queryByTestId("resource-select-missing")).toBeNull();
  });

  it("matches the namespace in an all-namespaces table; null namespace = first by name", async () => {
    const rows = [row("api", "checkout"), row("api", "web")];
    mount(server(rows), { namespace: "web", name: "api", token: 1 }, { namespace: "*" });
    await waitFor(() => expect(selectedId()).toBe(rid("api", "web")));
  });

  it("a new token selects again after the user moved away", async () => {
    const { rerender } = mount(server([row("a", "checkout"), row("b", "checkout")]), { namespace: "checkout", name: "b", token: 1 });
    await waitFor(() => expect(selectedId()).toBe(rid("b", "checkout")));
    fireEvent.keyDown(grid(), { key: "ArrowUp" });
    expect(selectedId()).toBe(rid("a", "checkout"));
    rerender({ namespace: "checkout", name: "b", token: 1 });
    expect(selectedId()).toBe(rid("a", "checkout"));
    await act(async () => rerender({ namespace: "checkout", name: "b", token: 2 }));
    await waitFor(() => expect(selectedId()).toBe(rid("b", "checkout")));
  });

  it("without select nothing changes (no note, no focus steal)", async () => {
    mount(server([row("a", "checkout")]), undefined);
    await screen.findByText("a");
    expect(screen.queryByTestId("resource-select-missing")).toBeNull();
    expect(document.activeElement).not.toBe(grid());
    expect(selectedId()).toBeNull();
  });

  it("the requested name renders as text only", async () => {
    mount(server([row("a", "checkout")]), { namespace: "checkout", name: EVIL, token: 1 });
    const missing = await screen.findByTestId("resource-select-missing");
    expect(missing.querySelector("img")).toBeNull();
    expect(missing.textContent).toBe(`${EVIL} is not in the loaded rows`);
  });
});
