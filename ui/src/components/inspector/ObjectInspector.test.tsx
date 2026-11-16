/**
 * CS-21-2a acceptance - generic ObjectInspector (DOM contract in
 * ./ObjectInspector.tsx).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ManifestView, ResourceRef } from "../../lib/bindings";

const EVIL = '<img src=x onerror="alert(1)">';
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
const view = (over: Partial<ManifestView> = {}): ManifestView => ({
  text: "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n",
  format: "yaml",
  masked: false,
  editable: true,
  kind: "Deployment",
  apiVersion: "apps/v1",
  ...over,
});
const snapshot = {
  kindLabel: "Deployment",
  columns: [
    { name: "Name", type: "string", format: "name", priority: 0, description: "" },
    { name: "Ready", type: "string", format: "", priority: 0, description: "" },
  ],
  row: { uid: "u", name: "web", namespace: "checkout", resourceVersion: "1", createdAt: null, cells: ["web", EVIL] },
};

describe("ObjectInspector", () => {
  it("loads the manifest once for the activity's ref and renders it as text", async () => {
    const load = vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>(async () => view());
    render(<ObjectInspector activity={activity()} loadManifest={load} onClose={() => {}} />);
    expect(screen.getByTestId("object-inspector-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("object-inspector-manifest").textContent).toContain("kind: Deployment"));
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("prod-eu-west", {
      group: "apps",
      version: "v1",
      resource: "deployments",
      namespace: "checkout",
      name: "web",
    });
    expect(screen.getByTestId("object-inspector-name").textContent).toBe("web");
    expect(screen.getByTestId("object-inspector-kind").textContent).toBe("deployments");
  });

  it("cluster-scoped object loads with namespace null", async () => {
    const load = vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>(async () => view({ kind: "Node" }));
    render(<ObjectInspector activity={activity({ namespace: "*", target: "obj/v1/nodes@node-a" })} loadManifest={load} onClose={() => {}} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(load.mock.calls[0][1]).toMatchObject({ resource: "nodes", namespace: null, name: "node-a" });
  });

  it("overview shows snapshot cells as text; kind label from the snapshot", async () => {
    render(<ObjectInspector activity={activity()} snapshot={snapshot} loadManifest={async () => view()} onClose={() => {}} />);
    const overview = screen.getByTestId("object-inspector-overview");
    expect(overview.textContent).toContain("Ready");
    expect(overview.textContent).toContain(EVIL);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByTestId("object-inspector-kind").textContent).toBe("Deployment");
    await waitFor(() => expect(screen.getByTestId("object-inspector-manifest")).toBeTruthy());
  });

  it("no snapshot -> no overview section", async () => {
    render(<ObjectInspector activity={activity()} loadManifest={async () => view()} onClose={() => {}} />);
    expect(screen.queryByTestId("object-inspector-overview")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("object-inspector-manifest")).toBeTruthy());
  });

  it("a masked manifest says Secret values are hidden", async () => {
    render(
      <ObjectInspector
        activity={activity({ target: "obj/v1/secrets@db" })}
        loadManifest={async () => view({ masked: true, editable: false, kind: "Secret", text: "data:\n  k: <masked>\n" })}
        onClose={() => {}}
      />,
    );
    expect((await screen.findByTestId("object-inspector-masked")).textContent).toContain("Secret values are hidden");
  });

  it("manifest text is never rendered as HTML", async () => {
    render(<ObjectInspector activity={activity()} loadManifest={async () => view({ text: `note: ${EVIL}\n` })} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("object-inspector-manifest").textContent).toContain(EVIL));
    expect(document.querySelector("img")).toBeNull();
  });

  it("an error is shown with Retry, which loads again", async () => {
    const load = vi
      .fn<(c: string, t: ResourceRef) => Promise<ManifestView>>()
      .mockRejectedValueOnce({ kind: "k8s", code: 403, reason: "Forbidden", hint: "no access to deployments" })
      .mockResolvedValueOnce(view());
    render(<ObjectInspector activity={activity()} loadManifest={load} onClose={() => {}} />);
    const err = await screen.findByTestId("object-inspector-error");
    expect(err.getAttribute("role")).toBe("alert");
    expect(err.textContent).toContain("no access to deployments");
    fireEvent.click(screen.getByTestId("object-inspector-retry"));
    await waitFor(() => expect(screen.getByTestId("object-inspector-manifest").textContent).toContain("kind: Deployment"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("invalid target: alert, no load", () => {
    const load = vi.fn();
    render(<ObjectInspector activity={activity({ target: "pod/x" })} loadManifest={load} onClose={() => {}} />);
    expect(screen.getByTestId("object-inspector-invalid").getAttribute("role")).toBe("alert");
    expect(load).not.toHaveBeenCalled();
  });

  it("toolbar hosts actions + Close; Escape and Close call onClose", async () => {
    const onClose = vi.fn();
    render(
      <ObjectInspector
        activity={activity()}
        loadManifest={async () => view()}
        actions={<button type="button">Delete…</button>}
        onClose={onClose}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Object actions" });
    expect(toolbar.textContent).toContain("Delete…");
    fireEvent.click(screen.getByTestId("object-inspector-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId("object-inspector"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByTestId("object-inspector-manifest")).toBeTruthy());
  });
});
