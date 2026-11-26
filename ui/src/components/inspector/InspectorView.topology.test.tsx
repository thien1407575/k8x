/**
 * CS-33 slice 33-3b acceptance - optional Topology tab in the pod `InspectorView`.
 * Planner-owned - READ-ONLY for implementers.
 *
 * New OPTIONAL prop on InspectorViewProps (absent = unchanged DOM):
 *   topology?: { namespace: string; context: string; api?: TopologyApi; onOpenNode: (n: TopoNode) => void }
 * The root is the pod itself ({kind:"Pod", name}). When present: `inspector-topology-tab` button
 * (aria-pressed) after the describe summary loaded; click mounts `topology-panel` lazily (zero calls
 * before), click again hides it. Existing sections stay mounted.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MOCK_POD_EVENTS } from "../../lib/inspect/events.fixtures";
import { RESULT_FULL } from "../../lib/topology/fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const activity: Activity = {
  id: "a-9",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

async function mount(withTopology: boolean) {
  const api = { get: vi.fn(async () => RESULT_FULL) };
  const onOpenNode = vi.fn();
  render(
    <InspectorView
      activity={activity}
      loadDescribe={vi.fn<LoadDescribe>(async () => structuredClone(MOCK_POD_DESCRIBE[NAME]))}
      loadEvents={vi.fn<LoadEvents>(async () => structuredClone(MOCK_POD_EVENTS[NAME]))}
      topology={withTopology ? { namespace: "checkout", context: "prod-eu", api, onOpenNode } : undefined}
    />,
  );
  await screen.findByTestId("inspector-status");
  return { api, onOpenNode };
}

/** CS-46 integrity-ack: Topology is a tab of the ONE frame tablist (no longer a ⋯ menu item). */
function topologyTab(): HTMLElement {
  return screen.getByRole("tab", { name: "Topology" });
}

describe("InspectorView - Topology tab (CS-33)", () => {
  it("absent prop: no topology control", async () => {
    await mount(false);
    expect(screen.queryByRole("tab", { name: "Topology" })).toBeNull();
    expect(screen.queryByTestId("inspector-topology-tab")).toBeNull();
  });

  it("present: tab after load (not in the menu), panel not mounted, zero calls", async () => {
    const { api } = await mount(true);
    expect(topologyTab().getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByTestId("inspector-topology-tab")).toBeNull();
    expect(screen.queryByTestId("topology-panel")).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("tab loads the pod as root once; back to Overview hides it; sections stay", async () => {
    const { api } = await mount(true);
    fireEvent.click(topologyTab());
    await screen.findByTestId("topology-graph");
    expect(api.get).toHaveBeenCalledWith("prod-eu-west", "checkout", { kind: "Pod", name: NAME });
    expect(screen.getByTestId("topology-panel").closest("[hidden]")).toBeNull();
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect((screen.getByTestId("inspector-topology") as HTMLElement).hidden).toBe(true);
    fireEvent.click(topologyTab());
    expect((screen.getByTestId("inspector-topology") as HTMLElement).hidden).toBe(false);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("opening a node forwards it", async () => {
    const { onOpenNode } = await mount(true);
    fireEvent.click(topologyTab());
    fireEvent.doubleClick(await screen.findByTestId("topo-node-Deployment/web"));
    expect(onOpenNode).toHaveBeenCalledWith(expect.objectContaining({ id: "Deployment/web" }));
  });
});
