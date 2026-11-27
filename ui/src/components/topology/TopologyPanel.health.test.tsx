/**
 * CS-47 47-3 (implementer-owned) — Topology health overlay (design.md §6):
 * a Deployment node turns warn when the pod graph is ok but a Warning event exists; the inspector's
 * `rootHealth` is merged on the root; the overlay never improves a `bad` node; no events call
 * for a graph without workload nodes; a failed events read leaves the graph as loaded.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { TopologyResult, TopologyRoot } from "../../lib/api";
import { DEP, POD_A, RESULT_FULL, TOPO_FULL, node } from "../../lib/topology/fixtures";
import { healthLabel } from "../../lib/topology/layout";

const listResourceTable = vi.fn();
vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  listResourceTable: (...a: unknown[]) => listResourceTable(...a),
}));

import TopologyPanel from "./TopologyPanel";

const ROOT: TopologyRoot = { kind: "Deployment", name: "web" };
const apiOf = (r: TopologyResult) => ({ get: vi.fn(async () => r) });

const eventsPage = (rows: { namespace: string; cells: string[] }[]) => ({
  clusterId: "c1",
  gvr: "v1/events",
  namespaced: true,
  namespace: "shop",
  columns: [
    { name: "Object", type: "string" },
    { name: "Reason", type: "string" },
  ],
  rows: rows.map((r, i) => ({ uid: `ev-${i}`, name: `ev-${i}`, resourceVersion: null, createdAt: null, ...r })),
  continueToken: null,
  resourceVersion: null,
  remainingItemCount: null,
  truncatedRows: false,
  truncatedColumns: false,
});

const withDepHealth = (health: "ok" | "bad"): TopologyResult => ({
  ...RESULT_FULL,
  topology: { ...TOPO_FULL, nodes: TOPO_FULL.nodes.map((n) => (n.id === DEP.id ? { ...n, health } : n)) },
});
const labelOf = (id: string) => screen.getByTestId(`topo-node-${id}`).getAttribute("aria-label") ?? "";

afterEach(() => listResourceTable.mockReset());

describe("TopologyPanel health overlay (CS-47 47-3)", () => {
  it("(d) Deployment node is warn when the pod graph is ok but a Warning event exists", async () => {
    listResourceTable.mockResolvedValue(eventsPage([{ namespace: "shop", cells: ["deployment/web", "Unhealthy"] }]));
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(withDepHealth("ok"))} onOpenNode={vi.fn()} />);
    await screen.findByTestId("topology-graph");
    await waitFor(() => expect(labelOf(DEP.id)).toContain(healthLabel("warn")));
    expect(listResourceTable).toHaveBeenCalledTimes(1);
    expect(listResourceTable.mock.calls[0][0]).toMatchObject({ resource: "events", namespace: "shop", fieldSelector: "type=Warning", clusterId: "c1" });
  });

  it("a Warning on an owned pod rolls up to the Deployment node", async () => {
    listResourceTable.mockResolvedValue(eventsPage([{ namespace: "shop", cells: ["pod/web-7d9f8c6b5d-abcde", "BackOff"] }]));
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(withDepHealth("ok"))} onOpenNode={vi.fn()} />);
    await screen.findByTestId("topology-graph");
    await waitFor(() => expect(labelOf(DEP.id)).toContain(healthLabel("warn")));
  });

  it("no event: the node keeps the loaded health", async () => {
    listResourceTable.mockResolvedValue(eventsPage([]));
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(withDepHealth("ok"))} onOpenNode={vi.fn()} />);
    await screen.findByTestId("topology-graph");
    await waitFor(() => expect(listResourceTable).toHaveBeenCalled());
    expect(labelOf(DEP.id)).toContain(healthLabel("ok"));
  });

  it("rootHealth err marks the root bad", async () => {
    listResourceTable.mockResolvedValue(eventsPage([]));
    render(
      <TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} rootHealth={{ id: DEP.id, tone: "err" }} api={apiOf(withDepHealth("ok"))} onOpenNode={vi.fn()} />,
    );
    await screen.findByTestId("topology-graph");
    await waitFor(() => expect(labelOf(DEP.id)).toContain(healthLabel("bad")));
  });

  it("rootHealth ok never improves a bad node", async () => {
    listResourceTable.mockResolvedValue(eventsPage([]));
    render(
      <TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} rootHealth={{ id: DEP.id, tone: "ok" }} api={apiOf(withDepHealth("bad"))} onOpenNode={vi.fn()} />,
    );
    await screen.findByTestId("topology-graph");
    await waitFor(() => expect(listResourceTable).toHaveBeenCalled());
    expect(labelOf(DEP.id)).toContain(healthLabel("bad"));
  });

  it("a failed events read leaves the graph as loaded (no error UI)", async () => {
    // Real IPC failures reject with a plain `{ kind, message }` object (see TopologyPanel.test "error").
    listResourceTable.mockRejectedValue({ kind: "forbidden", message: "events denied" });
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(withDepHealth("ok"))} onOpenNode={vi.fn()} />);
    await screen.findByTestId("topology-graph");
    await waitFor(() => expect(listResourceTable.mock.calls.length).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(labelOf(DEP.id)).toContain(healthLabel("ok"));
    expect(screen.queryByTestId("topo-error")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a graph without workload nodes makes no events call", async () => {
    const pod = node("Pod", "solo");
    const result: TopologyResult = { topology: { namespace: "shop", root: pod.id, nodes: [pod, POD_A], edges: [], truncated: false, omitted: 0 }, unavailable: [] };
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={{ kind: "Pod", name: "solo" }} api={apiOf(result)} onOpenNode={vi.fn()} />);
    await screen.findByTestId("topology-graph");
    expect(listResourceTable).not.toHaveBeenCalled();
  });
});
