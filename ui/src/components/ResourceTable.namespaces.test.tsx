/**
 * CS-35 S4 (35-4) acceptance: selecting 2+ namespaces lists all of them. The UI fans out one
 * `listTable` call per namespace (max 6, `MAX_NAMESPACE_SUBSET`); no backend change.
 * Selection comes from the filter scope (`-n a,b`) and the ListFrame chips. RED until 35-4:
 * today a `namespaces` scope collapses to ONE all-namespaces request.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResourceTable, { type DiscoverFn, type ListTableFn } from "./ResourceTable";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { MOCK_DISCOVERY } from "../lib/discovery/fixtures";
import type { Activity } from "../lib/shell/activity";

const NOW = Date.parse("2026-11-13T12:00:00Z");

const activity = (): Activity => ({
  id: "a-1",
  kind: "resources",
  clusterId: "c1",
  namespace: "checkout",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
});

const col = (name: string): TableColumn => ({ name, type: "string", format: "", priority: 0, description: name });
const row = (ns: string, name: string): TableRow => ({
  uid: `uid-${ns}-${name}`,
  name,
  namespace: ns,
  resourceVersion: "1",
  createdAt: "2026-11-13T09:00:00Z",
  cells: [name, "1/1"],
});

/** Fake server: rows per namespace; an all-namespaces request returns every row. */
function server(byNs: Record<string, TableRow[]>) {
  return vi.fn<ListTableFn>(async (args: ListTableArgs): Promise<ResourceTablePage> => {
    const rows = args.allNamespaces ? Object.values(byNs).flat() : (byNs[args.namespace ?? ""] ?? []);
    return {
      clusterId: args.clusterId,
      gvr: "apps/v1/deployments",
      namespaced: true,
      namespace: args.allNamespaces ? null : args.namespace,
      columns: [col("Name"), col("Ready")],
      rows: structuredClone(rows),
      continueToken: null,
      resourceVersion: "1",
      remainingItemCount: null,
      truncatedRows: false,
      truncatedColumns: false,
    };
  });
}

const discover: DiscoverFn = async () => structuredClone(MOCK_DISCOVERY) as ClusterDiscovery;

function mount(list: ListTableFn) {
  return render(
    <ResourceTable activity={activity()} listTable={list} discover={discover} viewportHeight={600} now={() => NOW} />,
  );
}

/** Name cell of every rendered row (the namespace column comes first when shown). */
const rowTexts = () => screen.queryAllByTestId("resource-row").map((r) => r.textContent ?? "");
const applyFilter = (text: string) => {
  const input = screen.getByTestId("filter-input") as HTMLInputElement;
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
};
/** Calls made after the mount request. */
const after = (list: ReturnType<typeof server>) => list.mock.calls.slice(1).map((c) => c[0]);

const DATA = {
  checkout: [row("checkout", "pay")],
  default: [row("default", "web")],
  "kube-system": [row("kube-system", "coredns")],
};

describe("ResourceTable — namespace multi-select fan-out (35-4)", () => {
  it("2 namespaces: one request per namespace, never an all-namespaces request, rows of both listed", async () => {
    const list = server(DATA);
    mount(list);
    await screen.findByText("pay");
    applyFilter("-n default,kube-system");
    await waitFor(() => expect(screen.getByText("web")).toBeTruthy());
    expect(screen.getByText("coredns")).toBeTruthy();
    expect(screen.queryByText("pay")).toBeNull();
    const calls = after(list);
    expect(calls.map((a) => a.namespace).sort()).toEqual(["default", "kube-system"]);
    expect(calls.every((a) => a.allNamespaces === false)).toBe(true);
  });

  it("merges in the requested namespace order and de-duplicates by uid", async () => {
    const dup = row("default", "web");
    const list = server({ default: [dup, row("default", "api")], "kube-system": [dup, row("kube-system", "coredns")] });
    mount(list);
    await screen.findByTestId("resource-scroll");
    applyFilter("-n kube-system,default");
    await waitFor(() => expect(rowTexts().length).toBe(3));
    const texts = rowTexts();
    expect(texts[0]).toContain("coredns");
    expect(texts[1]).toContain("web");
    expect(texts[2]).toContain("api");
  });

  it("6 namespaces (the cap) fan out to 6 requests", async () => {
    const names = ["a", "b", "c", "d", "e", "f"];
    const data = Object.fromEntries(names.map((n) => [n, [row(n, `p-${n}`)]]));
    const list = server(data);
    mount(list);
    await screen.findByTestId("resource-scroll");
    applyFilter(`-n ${names.join(",")}`);
    await waitFor(() => expect(rowTexts().length).toBe(6));
    expect(
      after(list)
        .map((a) => a.namespace)
        .sort(),
    ).toEqual(names);
  });

  it("shows one chip per selected namespace in the list frame", async () => {
    const list = server(DATA);
    mount(list);
    await screen.findByTestId("resource-scroll");
    applyFilter("-n default,kube-system");
    const chips = await screen.findByTestId("list-namespaces");
    expect(chips.textContent).toContain("default");
    expect(chips.textContent).toContain("kube-system");
  });

  it("removing a chip re-lists only the remaining namespace", async () => {
    const list = server(DATA);
    mount(list);
    await screen.findByTestId("resource-scroll");
    applyFilter("-n default,kube-system");
    await waitFor(() => expect(screen.getByText("coredns")).toBeTruthy());
    list.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Remove namespace kube-system" }));
    await waitFor(() => expect(screen.queryByText("coredns")).toBeNull());
    expect(screen.getByText("web")).toBeTruthy();
    expect(list.mock.calls.map((c) => c[0].namespace)).toEqual(["default"]);
    expect(list.mock.calls.every((c) => c[0].allNamespaces === false)).toBe(true);
  });

  it("Refresh re-fans out one request per selected namespace", async () => {
    const list = server(DATA);
    mount(list);
    await screen.findByTestId("resource-scroll");
    applyFilter("-n default,kube-system");
    await waitFor(() => expect(screen.getByText("coredns")).toBeTruthy());
    list.mockClear();
    fireEvent.click(screen.getByTestId("resource-refresh"));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list.mock.calls.map((c) => c[0].namespace).sort()).toEqual(["default", "kube-system"]);
    expect(screen.getByText("web")).toBeTruthy();
    expect(screen.getByText("coredns")).toBeTruthy();
  });
});
