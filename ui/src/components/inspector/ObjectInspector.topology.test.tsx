/**
 * CS-33 slice 33-3b acceptance - optional Topology tab in `ObjectInspector` (ui-ux.md section 2:
 * entry from the inspector of Deployment/StatefulSet/DaemonSet/CronJob/Job/ReplicaSet/Service/Ingress).
 * Planner-owned - READ-ONLY for implementers.
 *
 * New OPTIONAL prop on ObjectInspectorProps (absent = byte-identical DOM, existing tests unedited):
 *   topology?: { root: TopologyRoot; namespace: string; context: string; api?: TopologyApi;
 *                onOpenNode: (n: TopoNode) => void }
 * When present: a tablist (`object-inspector-tabs`) with `object-inspector-tab-overview` (selected,
 * the existing body) and `object-inspector-tab-topology`. The panel mounts LAZILY on first select
 * (no topology call before) as `topology-panel`; switching back shows the body again.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ObjectView, ResourceEvents_Serialize } from "../../lib/bindings";
import { RESULT_FULL } from "../../lib/topology/fixtures";

const activity: Activity = {
  id: "a-9",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "obj/apps/v1/deployments@web",
  zone: "right",
  pinned: false,
  sessionId: null,
};
const objectView: ObjectView = {
  json: JSON.stringify({ apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "checkout" }, spec: { replicas: 2 } }),
  kind: "Deployment",
  apiVersion: "apps/v1",
  masked: false,
  truncated: false,
};
const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };

function mount(withTopology: boolean) {
  const api = { get: vi.fn(async () => RESULT_FULL) };
  const onOpenNode = vi.fn();
  render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn()}
      loadObject={vi.fn(async () => objectView)}
      loadEvents={vi.fn(async () => noEvents)}
      onClose={vi.fn()}
      topology={withTopology ? { root: { kind: "Deployment", name: "web" }, namespace: "checkout", context: "prod-eu", api, onOpenNode } : undefined}
    />,
  );
  return { api, onOpenNode };
}

describe("ObjectInspector - Topology tab (CS-33)", () => {
  // CS-46 integrity-ack: the inner tablist is gone; the ONE frame tablist ("Inspector views")
  // carries Overview/Topology/... as role=tab. Lazy-mount and one-call assertions are kept.
  it("absent prop: no topology tab (the frame tablist has no Topology)", async () => {
    mount(false);
    await screen.findByTestId("object-body-overview");
    expect(screen.queryByRole("tab", { name: "Topology" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Overview" })).toBeTruthy();
  });

  it("present: Overview selected first and the panel is not mounted (lazy, zero calls)", async () => {
    const { api } = mount(true);
    await screen.findByTestId("object-body-overview");
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Topology" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByTestId("topology-panel")).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("selecting Topology loads once for the root and namespace; Overview returns the body", async () => {
    const { api } = mount(true);
    fireEvent.click(await screen.findByRole("tab", { name: "Topology" }));
    await screen.findByTestId("topology-graph");
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith("prod-eu-west", "checkout", { kind: "Deployment", name: "web" });
    expect(screen.getByTestId("topology-banner").textContent).toContain("prod-eu");
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(await screen.findByTestId("object-body-overview")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Topology" }));
    await screen.findByTestId("topology-graph");
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("opening a node forwards to onOpenNode", async () => {
    const { onOpenNode } = mount(true);
    fireEvent.click(await screen.findByRole("tab", { name: "Topology" }));
    fireEvent.doubleClick(await screen.findByTestId("topo-node-Deployment/web"));
    expect(onOpenNode).toHaveBeenCalledWith(expect.objectContaining({ id: "Deployment/web" }));
  });
});
