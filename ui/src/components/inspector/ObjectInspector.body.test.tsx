/**
 * CS-21-2c acceptance - ObjectInspector wiring of the new body.
 *
 * Contract (additive; `ObjectInspector.test.tsx` stays green unedited):
 *   - when BOTH optional props `loadObject` and `loadEvents` are given, the
 *     body is `ObjectBody` and `loadManifest` is NOT called (no
 *     `object-inspector-manifest` section);
 *   - header (kind/name/close/Esc), toolbar `actions` and the snapshot overview
 *     `object-inspector-overview` keep working;
 *   - the loaders receive the activity's `clusterId` and `objectRefOf(activity)`;
 *   - an invalid target still shows `object-inspector-invalid` with zero loads.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ManifestView, ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../lib/bindings";

const activity = (over: Partial<Activity> = {}): Activity => ({
  id: "a-9",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "obj/apps/v1/deployments@web",
  zone: "right",
  pinned: false,
  sessionId: null,
  ...over,
});
const objectView: ObjectView = {
  json: JSON.stringify({ apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "checkout" }, spec: { replicas: 2 } }),
  kind: "Deployment",
  apiVersion: "apps/v1",
  masked: false,
  truncated: false,
};
const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
const ref: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };

function setup(over: Partial<Activity> = {}, onClose: () => void = () => {}) {
  const loadManifest = vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>();
  const loadObject = vi.fn<(c: string, t: ResourceRef) => Promise<ObjectView>>(async () => objectView);
  const loadEvents = vi.fn<(c: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents);
  render(
    <ObjectInspector
      activity={activity(over)}
      loadManifest={loadManifest}
      loadObject={loadObject}
      loadEvents={loadEvents}
      onClose={onClose}
    />,
  );
  return { loadManifest, loadObject, loadEvents };
}

describe("ObjectInspector with loadObject + loadEvents", () => {
  it("renders ObjectBody (overview + JSON + events) and never calls loadManifest", async () => {
    const { loadManifest, loadObject, loadEvents } = setup();
    await screen.findByTestId("object-body-overview");
    // CS-34 R-1c-1: Raw JSON is collapsed by default; open it before asserting the JSON body.
    const jsonToggle = screen.getByTestId("section-json-toggle");
    if (jsonToggle.getAttribute("aria-expanded") === "false") fireEvent.click(jsonToggle);
    expect(await screen.findByTestId("object-body-json")).toBeTruthy();
    await screen.findByTestId("object-events-empty");
    expect(screen.queryByTestId("object-inspector-manifest")).toBeNull();
    expect(loadManifest).not.toHaveBeenCalled();
    expect(loadObject).toHaveBeenCalledTimes(1);
    expect(loadObject).toHaveBeenCalledWith("prod-eu-west", ref);
    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(loadEvents).toHaveBeenCalledWith("prod-eu-west", ref);
  });

  it("header and Esc/close still work", async () => {
    const onClose = vi.fn();
    setup({}, onClose);
    await screen.findByTestId("object-body-overview");
    expect(screen.getByTestId("object-inspector-name").textContent).toBe("web");
    fireEvent.click(screen.getByTestId("object-inspector-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId("object-inspector"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("invalid target: alert, zero loads", () => {
    const { loadObject, loadEvents, loadManifest } = setup({ target: "obj/not-a-gvr@x" });
    expect(screen.getByTestId("object-inspector-invalid")).toBeTruthy();
    expect(loadObject).not.toHaveBeenCalled();
    expect(loadEvents).not.toHaveBeenCalled();
    expect(loadManifest).not.toHaveBeenCalled();
  });

  it("only loadObject given (no loadEvents): legacy manifest path is kept", async () => {
    const loadManifest = vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>(async () => ({
      text: "kind: Deployment\n",
      format: "yaml",
      masked: false,
      editable: true,
      kind: "Deployment",
      apiVersion: "apps/v1",
    }));
    const loadObject = vi.fn<(c: string, t: ResourceRef) => Promise<ObjectView>>(async () => objectView);
    render(<ObjectInspector activity={activity()} loadManifest={loadManifest} loadObject={loadObject} onClose={() => {}} />);
    expect(await screen.findByTestId("object-inspector-manifest")).toBeTruthy();
    expect(loadObject).not.toHaveBeenCalled();
  });
});
