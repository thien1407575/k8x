/**
 * CS-33 slice 33-3b acceptance - `components/topology/TopologyPanel.tsx` (ui-ux.md sections 2/4).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export default function TopologyPanel(props: {
 *     clusterId: string; context: string; namespace: string;
 *     root?: TopologyRoot;                         // absent = standalone: show the root form
 *     api?: TopologyApi;                           // default defaultTopologyApi
 *     onOpenNode: (node: TopoNode) => void;
 *   }): JSX.Element
 * Test ids: topology-panel, topology-banner (context + namespace as text), topo-kind-select,
 * topo-name-input, topo-load, topo-refresh, topo-loading (spinner only after 200 ms), topo-error
 * + topo-retry, plus TopologyGraph / TopologyLegend ids. Kind select offers the TopoKind roots
 * (Deployment, StatefulSet, DaemonSet, CronJob, Job, ReplicaSet, Service, Ingress, Pod).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TopologyPanel from "./TopologyPanel";
import panelSource from "./TopologyPanel.tsx?raw";
import { DEP, RESULT_ALONE, RESULT_FULL, RESULT_PARTIAL, deferred } from "../../lib/topology/fixtures";
import type { TopologyResult, TopologyRoot } from "../../lib/api";

const ROOT: TopologyRoot = { kind: "Deployment", name: "web" };
const apiOf = (get: (c: string, ns: string, r: TopologyRoot) => Promise<TopologyResult>) => ({ get: vi.fn(get) });

afterEach(() => vi.useRealTimers());

describe("TopologyPanel - with a root", () => {
  it("banner shows context and namespace; loads once; draws graph and legend", async () => {
    const api = apiOf(async () => RESULT_FULL);
    render(<TopologyPanel clusterId="c1" context="prod-eu" namespace="shop" root={ROOT} api={api} onOpenNode={vi.fn()} />);
    const banner = screen.getByTestId("topology-banner").textContent ?? "";
    expect(banner).toContain("prod-eu");
    expect(banner).toContain("shop");
    await screen.findByTestId("topology-graph");
    expect(screen.getByTestId("topology-legend")).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith("c1", "shop", ROOT);
    expect(screen.queryByTestId("topo-name-input")).toBeNull();
  });

  it("loading: spinner appears only after 200 ms", async () => {
    vi.useFakeTimers();
    const d = deferred<TopologyResult>();
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(() => d.promise)} onOpenNode={vi.fn()} />);
    await vi.advanceTimersByTimeAsync(150);
    expect(screen.queryByTestId("topo-loading")).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(screen.getByTestId("topo-loading")).toBeTruthy();
    await act(async () => d.resolve(RESULT_FULL));
    expect(screen.queryByTestId("topo-loading")).toBeNull();
  });

  it("error: message plus Retry that refetches", async () => {
    const api = apiOf(async () => Promise.reject({ kind: "forbidden", message: "no access to pods" }));
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={api} onOpenNode={vi.fn()} />);
    expect((await screen.findByTestId("topo-error")).textContent).toContain("Request failed.");
    expect(screen.getByTestId("topo-error").textContent).not.toContain("no access to pods");
    api.get.mockImplementationOnce(async () => RESULT_FULL);
    fireEvent.click(screen.getByTestId("topo-retry"));
    await screen.findByTestId("topology-graph");
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("partial result shows the unavailable-kinds notice", async () => {
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(async () => RESULT_PARTIAL)} onOpenNode={vi.fn()} />);
    expect((await screen.findByTestId("topo-unavailable-kinds")).textContent).toContain("Ingress");
  });

  it("Refresh refetches", async () => {
    const api = apiOf(async () => RESULT_FULL);
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={api} onOpenNode={vi.fn()} />);
    await screen.findByTestId("topology-graph");
    fireEvent.click(screen.getByTestId("topo-refresh"));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it("opening a node forwards it", async () => {
    const onOpenNode = vi.fn();
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(async () => RESULT_FULL)} onOpenNode={onOpenNode} />);
    await screen.findByTestId("topology-graph");
    fireEvent.doubleClick(screen.getByTestId(`topo-node-${DEP.id}`));
    expect(onOpenNode).toHaveBeenCalledWith(expect.objectContaining({ id: DEP.id }));
  });

  it("root alone renders the empty copy", async () => {
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" root={ROOT} api={apiOf(async () => RESULT_ALONE)} onOpenNode={vi.fn()} />);
    expect((await screen.findByTestId("topo-empty")).textContent).toContain("Nothing else is connected");
  });
});

describe("TopologyPanel - standalone (no root)", () => {
  it("shows the root form and loads nothing until Load", () => {
    const api = apiOf(async () => RESULT_FULL);
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" api={api} onOpenNode={vi.fn()} />);
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.queryByTestId("topology-graph")).toBeNull();
    const kinds = Array.from((screen.getByTestId("topo-kind-select") as HTMLSelectElement).options).map((o) => o.value);
    expect(kinds).toEqual(["Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job", "ReplicaSet", "Service", "Ingress", "Pod"]);
  });

  it("Load is disabled for an empty name and sends the chosen kind and trimmed name", async () => {
    const api = apiOf(async () => RESULT_FULL);
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" api={api} onOpenNode={vi.fn()} />);
    const load = screen.getByTestId("topo-load") as HTMLButtonElement;
    expect(load.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("topo-kind-select"), { target: { value: "Service" } });
    fireEvent.change(screen.getByTestId("topo-name-input"), { target: { value: "  web  " } });
    expect(load.disabled).toBe(false);
    fireEvent.click(load);
    await screen.findByTestId("topology-graph");
    expect(api.get).toHaveBeenCalledWith("c1", "shop", { kind: "Service", name: "web" });
  });

  it("pressing Enter in the name input loads", async () => {
    const api = apiOf(async () => RESULT_FULL);
    render(<TopologyPanel clusterId="c1" context="x" namespace="shop" api={api} onOpenNode={vi.fn()} />);
    fireEvent.change(screen.getByTestId("topo-name-input"), { target: { value: "web" } });
    fireEvent.keyDown(screen.getByTestId("topo-name-input"), { key: "Enter" });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  });
});

describe("TopologyPanel - source hygiene", () => {
  it("no HTML injection, no Storage", () => {
    for (const banned of ["dangerouslySetInnerHTML", "innerHTML", "localStorage", "sessionStorage"]) expect(panelSource, banned).not.toContain(banned);
  });
});
