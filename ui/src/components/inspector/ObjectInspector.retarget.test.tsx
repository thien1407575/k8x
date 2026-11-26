/**
 * CS-46 [red] — no stale content when the Inspector changes object or kind
 * (spec "No stale content on retarget"). The activity id is KEPT and only
 * `target`/`namespace` change, so nothing remounts: any local state that is not
 * reset by identity leaks from the previous object. Queries are role-based on
 * purpose so the test survives the frame's DOM changes (tabs move into the frame).
 *
 * Fails today:
 * - the selected tab (`topology`) survives a retarget to another Deployment;
 * - an Event gets no tablist at all (no Overview + YAML pair).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../lib/bindings";
import { RESULT_FULL } from "../../lib/topology/fixtures";

const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };

const DOCS: Record<string, Record<string, unknown>> = {
  web: { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "checkout" }, spec: { replicas: 2 } },
  api: { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "api", namespace: "checkout" }, spec: { replicas: 3 } },
  e1: {
    apiVersion: "v1",
    kind: "Event",
    metadata: { name: "e1", namespace: "checkout" },
    reason: "BackOff",
    type: "Warning",
    message: "Back-off restarting failed container",
  },
};

const loadObject = vi.fn(async (_cluster: string, t: ResourceRef): Promise<ObjectView> => {
  const doc = DOCS[t.name] ?? DOCS.web!;
  return { json: JSON.stringify(doc), kind: String(doc.kind), apiVersion: String(doc.apiVersion), masked: false, truncated: false };
});
const loadEvents = vi.fn(async (): Promise<ResourceEvents_Serialize> => noEvents);

const activity = (target: string): Activity => ({
  id: "a-1", // SAME id for every target: the reuse case
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

const topologyFor = (name: string) => ({
  root: { kind: "Deployment" as const, name },
  namespace: "checkout",
  context: "prod-eu",
  api: { get: vi.fn(async () => RESULT_FULL) },
  onOpenNode: vi.fn(),
});

function tree(target: string, withTopology: boolean, name: string) {
  return (
    <ObjectInspector
      activity={activity(target)}
      loadManifest={vi.fn()}
      loadObject={loadObject}
      loadEvents={loadEvents}
      onClose={vi.fn()}
      topology={withTopology ? topologyFor(name) : undefined}
    />
  );
}

const heading = () => screen.getByRole("heading", { level: 2 });
const tab = (name: RegExp) => screen.getByRole("tab", { name });

describe("ObjectInspector — retarget keeps no state of the previous object", () => {
  it("Deployment -> Deployment while Topology is selected: the new object opens on Overview", async () => {
    const { rerender } = render(tree("obj/apps/v1/deployments@web", true, "web"));
    await waitFor(() => expect(heading().textContent).toBe("web"));
    fireEvent.click(tab(/^Topology/));
    expect(tab(/^Topology/).getAttribute("aria-selected")).toBe("true");

    rerender(tree("obj/apps/v1/deployments@api", true, "api"));
    await waitFor(() => expect(heading().textContent).toBe("api"));
    expect(tab(/^Overview/).getAttribute("aria-selected")).toBe("true");
    expect(tab(/^Topology/).getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByTestId("topology-panel")).toBeNull();
  });

  it("Deployment -> Event: only Overview + YAML remain, Overview selected, no Deployment text left", async () => {
    const { rerender } = render(tree("obj/apps/v1/deployments@web", true, "web"));
    await waitFor(() => expect(heading().textContent).toBe("web"));
    fireEvent.click(tab(/^Topology/));

    rerender(tree("obj/v1/events@e1", false, "e1"));
    await waitFor(() => expect(heading().textContent).toBe("e1"));
    const names = screen.getAllByRole("tab").map((t) => t.textContent?.replace(/\d+$/, "").trim());
    expect(names).toEqual(["Overview", "YAML"]);
    expect(tab(/^Overview/).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("tab", { name: /^Topology/ })).toBeNull();
    const region = screen.getByRole("region", { name: /Event e1/ });
    expect(within(region).queryByText(/Deployment/)).toBeNull();
  });
});
