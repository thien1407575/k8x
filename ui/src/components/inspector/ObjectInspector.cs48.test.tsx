/**
 * CS-48 48-3 (implementer-owned) — Node / Namespace / Event on the unified frame:
 * (a) the cordon icon calls the host binding (App dispatches `resource.cordon`, the existing dialog),
 * (b) a disabledReason (safe cluster / RBAC) disables the icon and exposes the reason,
 * (c) `use-namespace` calls the host binding only (no IPC mutation here),
 * (d) a cordoned node shows the badge, the `Scheduling disabled` banner and `uncordon`, plus NodePods.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const listResourceTable = vi.fn();
vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  listResourceTable: (...a: unknown[]) => listResourceTable(...a),
}));

import ObjectInspector, { type ObjectInspectorProps } from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ObjectView, ResourceEvents_Serialize } from "../../lib/bindings";

const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };

const activity = (target: string): Activity => ({
  id: "a-1",
  kind: "inspector",
  clusterId: "c1",
  namespace: "*",
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

const nodeDoc = (unschedulable: boolean) => ({
  apiVersion: "v1",
  kind: "Node",
  metadata: { name: "node-a" },
  spec: unschedulable ? { unschedulable: true } : {},
  status: { conditions: [{ type: "Ready", status: "True" }] },
});

function mount(target: string, doc: Record<string, unknown>, modelActions: ObjectInspectorProps["modelActions"]) {
  const kind = typeof doc.kind === "string" ? doc.kind : "";
  const loadObject = vi.fn(
    async (): Promise<ObjectView> => ({ json: JSON.stringify(doc), kind, apiVersion: "v1", masked: false, truncated: false }),
  );
  render(
    <ObjectInspector
      activity={activity(target)}
      loadManifest={vi.fn()}
      loadObject={loadObject as never}
      loadEvents={vi.fn(async () => noEvents) as never}
      modelActions={modelActions}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  listResourceTable.mockReset();
  listResourceTable.mockResolvedValue({ columns: [{ name: "Status" }], rows: [] });
});

describe("Node inspector (48-3)", () => {
  it("(a) the cordon icon calls the host binding; drain too", async () => {
    const cordon = vi.fn();
    const drain = vi.fn();
    mount("obj/v1/nodes@node-a", nodeDoc(false), { cordon: { onClick: cordon }, drain: { onClick: drain } });
    fireEvent.click(await screen.findByRole("button", { name: "Cordon" }));
    expect(cordon).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Drain" }));
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it("(b) a disabledReason disables the icons and exposes the reason", async () => {
    const onClick = vi.fn();
    const reason = "This cluster is marked safe: node operations are disabled.";
    mount("obj/v1/nodes@node-a", nodeDoc(false), { cordon: { onClick, disabledReason: reason }, drain: { onClick, disabledReason: reason } });
    const cordon = (await screen.findByRole("button", { name: "Cordon" })) as HTMLButtonElement;
    expect(cordon.disabled).toBe(true);
    expect(cordon.getAttribute("title")).toContain(reason);
    const describedBy = cordon.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(reason);
    fireEvent.click(cordon);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("no binding => no icon (no dead buttons)", async () => {
    mount("obj/v1/nodes@node-a", nodeDoc(false), undefined);
    await screen.findByTestId("object-inspector-refresh");
    expect(screen.queryByRole("button", { name: "Cordon" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Drain" })).toBeNull();
  });

  it("(d) cordoned node: Cordoned badge, banner, Uncordon icon, NodePods mounted once", async () => {
    mount("obj/v1/nodes@node-a", nodeDoc(true), { uncordon: { onClick: vi.fn() }, cordon: { onClick: vi.fn() } });
    expect(await screen.findByRole("button", { name: "Uncordon" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cordon" })).toBeNull();
    await waitFor(() => expect(screen.getByTestId("object-inspector-badge").textContent).toContain("Cordoned"));
    expect(screen.getByText("Scheduling disabled")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("node-pods")).toBeTruthy());
    expect(listResourceTable).toHaveBeenCalledTimes(1);
    expect(listResourceTable).toHaveBeenCalledWith(expect.objectContaining({ fieldSelector: "spec.nodeName=node-a" }));
  });
});

describe("Namespace and Event inspectors (48-3)", () => {
  it("(c) use-namespace calls only the host binding", async () => {
    const use = vi.fn();
    mount("obj/v1/namespaces@payments", { apiVersion: "v1", kind: "Namespace", metadata: { name: "payments" } }, { "use-namespace": { onClick: use } });
    fireEvent.click(await screen.findByRole("button", { name: "Use as namespace scope" }));
    expect(use).toHaveBeenCalledTimes(1);
    expect(listResourceTable).not.toHaveBeenCalled();
  });

  it("Event: Object row links to the involved object", async () => {
    mount(
      "obj/v1/events@web.1",
      { apiVersion: "v1", kind: "Event", metadata: { name: "web.1", namespace: "checkout" }, involvedObject: { kind: "Pod", name: "web-1", namespace: "checkout" } },
      undefined,
    );
    expect(await screen.findByTestId("kind-block-event-object")).toBeTruthy();
  });
});
