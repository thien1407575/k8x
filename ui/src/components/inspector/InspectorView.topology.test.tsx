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

/** CS-34: the overflow menu closes on item activation, so reopen it for every use. */
function openTopologyItem(): HTMLElement {
  if (screen.queryByRole("menu") === null) fireEvent.click(screen.getByTestId("inspector-menu"));
  return screen.getByTestId("inspector-topology-tab");
}

describe("InspectorView - Topology tab (CS-33)", () => {
  it("absent prop: no topology control", async () => {
    await mount(false);
    expect(screen.queryByTestId("inspector-topology-tab")).toBeNull();
  });

  it("present: menu item after load (not in the header), panel not mounted, zero calls", async () => {
    const { api } = await mount(true);
    // CS-34 (design.md §34-1b): Topology lives in the overflow menu, same test id.
    expect(screen.queryByTestId("inspector-topology-tab")).toBeNull();
    openTopologyItem();
    expect(screen.queryByTestId("topology-panel")).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("menu item loads the pod as root once; second activation hides; sections stay", async () => {
    const { api } = await mount(true);
    fireEvent.click(openTopologyItem());
    await screen.findByTestId("topology-graph");
    expect(api.get).toHaveBeenCalledWith("prod-eu-west", "checkout", { kind: "Pod", name: NAME });
    expect(screen.getByTestId("topology-panel")).toBeTruthy();
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    fireEvent.click(openTopologyItem());
    expect(screen.queryByTestId("topology-panel")).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("opening a node forwards it", async () => {
    const { onOpenNode } = await mount(true);
    fireEvent.click(openTopologyItem());
    fireEvent.doubleClick(await screen.findByTestId("topo-node-Deployment/web"));
    expect(onOpenNode).toHaveBeenCalledWith(expect.objectContaining({ id: "Deployment/web" }));
  });
});
