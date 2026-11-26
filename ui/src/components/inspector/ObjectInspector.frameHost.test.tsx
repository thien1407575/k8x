/**
 * CS-46 46-2 (implementer-owned) — hosts on the unified frame, per design.md §4/§5/§7:
 * (a) a tab round trip loads the object exactly once,
 * (b) the ⋯ Delete item reaches the same `onAction("delete")` path (App opens the typed confirm),
 * (c) a safe cluster disables Scale / Restart / Delete with the reason,
 * (d) a protected namespace disables Delete with the reason,
 * (e) the right zone shows ONE close (the frame's); the bottom dock keeps its own.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import ResourceActions from "../mutation/ResourceActions";
import TabStrip from "../shell/TabStrip";
import DockHeader from "../shell/DockHeader";
import { SAFE_REASON } from "../../lib/safeCluster/writeGate";
import type { Activity } from "../../lib/shell/activity";
import type { ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../lib/bindings";

const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
const DOC = {
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: "web", namespace: "checkout" },
  spec: { replicas: 2 },
};

const activity = (target: string, namespace = "checkout"): Activity => ({
  id: "a-1",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace,
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

const allowAll = () => Promise.resolve({ delete: "allowed", scale: "allowed", restart: "allowed" } as never);
const deployment = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };

type HostOpts = {
  loadObject?: ReturnType<typeof vi.fn>;
  onAction?: (kind: string) => void;
  safe?: boolean;
  target?: ResourceRef & { namespace: string | null };
  scope?: "namespaced" | "cluster";
  act?: Activity;
};

function host(o: HostOpts = {}) {
  const loadObject =
    o.loadObject ??
    vi.fn(
      async (): Promise<ObjectView> => ({
        json: JSON.stringify(DOC),
        kind: "Deployment",
        apiVersion: "apps/v1",
        masked: false,
        truncated: false,
      }),
    );
  const onAction = o.onAction ?? vi.fn();
  const target = o.target ?? deployment;
  const common = {
    clusterId: "prod-eu-west",
    target,
    scope: o.scope ?? ("namespaced" as const),
    checkAccess: allowAll,
    onAction: onAction as never,
    safeCluster: o.safe ?? false,
    presentation: "frame" as const,
  };
  render(
    <ObjectInspector
      activity={o.act ?? activity("obj/apps/v1/deployments@web")}
      loadManifest={vi.fn()}
      loadObject={loadObject as never}
      loadEvents={vi.fn(async () => noEvents) as never}
      actions={<ResourceActions {...common} framePart="row" />}
      menuActions={<ResourceActions {...common} framePart="menu" />}
      onClose={vi.fn()}
    />,
  );
  return { loadObject, onAction };
}

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "More actions" }));

describe("ObjectInspector on the unified frame (46-2)", () => {
  it("(a) a tab round trip calls loadObject exactly once", async () => {
    const { loadObject } = host();
    await waitFor(() => expect(loadObject).toHaveBeenCalledTimes(1));
    for (const name of [/^YAML/, /^Events/, /^Related/, /^Overview/]) {
      fireEvent.click(await screen.findByRole("tab", { name }));
      expect(screen.getByRole("tab", { name }).getAttribute("aria-selected")).toBe("true");
    }
    expect(loadObject).toHaveBeenCalledTimes(1);
  });

  it("(b) the ⋯ Delete item opens the same delete path (onAction('delete'))", async () => {
    const { onAction } = host();
    await screen.findByRole("tab", { name: /^Overview/ });
    openMenu();
    const del = await screen.findByTestId("resource-action-delete");
    await waitFor(() => expect(del.hasAttribute("disabled")).toBe(false));
    expect(del.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(del);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith("delete");
    // Delete is never in the icon row.
    expect(within(screen.getByTestId("object-inspector-header")).queryAllByRole("button", { name: /Delete/ })).toHaveLength(0);
  });

  it("(c) a safe cluster disables Scale, Restart and Delete with the reason", async () => {
    const { onAction } = host({ safe: true });
    const scale = await screen.findByRole("button", { name: /^Scale/ });
    const restart = screen.getByRole("button", { name: /^Restart/ });
    for (const b of [scale, restart]) {
      expect(b.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(b);
      const reason = document.getElementById(b.getAttribute("aria-describedby") ?? "none");
      expect(reason?.textContent).toContain(SAFE_REASON);
    }
    openMenu();
    const del = await screen.findByTestId("resource-action-delete");
    expect(del.getAttribute("aria-disabled")).toBe("true");
    // Read the reason while the menu is open (a click closes the menu).
    expect(document.getElementById(del.getAttribute("aria-describedby") ?? "none")?.textContent).toContain(SAFE_REASON);
    fireEvent.click(del);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("(d) a protected namespace disables Delete with the reason", async () => {
    const { onAction } = host({
      target: { group: "", version: "v1", resource: "namespaces", namespace: null, name: "kube-system" },
      scope: "cluster",
      act: activity("obj/v1/namespaces@kube-system", ""),
    });
    await screen.findByRole("tab", { name: /^Overview/ });
    openMenu();
    const del = await screen.findByTestId("resource-action-delete");
    expect(del.hasAttribute("disabled") || del.getAttribute("aria-disabled") === "true").toBe(true);
    const reason = document.getElementById(del.getAttribute("aria-describedby") ?? "none");
    expect(reason?.textContent).toMatch(/Protected/);
    fireEvent.click(del);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("(e) right zone: ONE close (the frame's); the bottom dock keeps its own", async () => {
    host();
    await screen.findByRole("tab", { name: /^Overview/ });
    expect(screen.getAllByRole("button", { name: /^Close/ })).toHaveLength(1);

    const tab = { ...activity("obj/apps/v1/deployments@web"), id: "t1" };
    const strip = (zone: "right" | "bottom", single: boolean) =>
      render(
        <TabStrip
          zone={zone}
          tabs={[tab]}
          activeId="t1"
          windowClusterId="prod-eu-west"
          onFocus={vi.fn()}
          onClose={vi.fn()}
          onCloseAll={vi.fn()}
          onMoveTo={vi.fn()}
          onTogglePin={vi.fn()}
          frameOwnsClose={single}
        />,
      );
    const right = strip("right", true);
    expect(within(right.container).queryByTestId("tab-close")).toBeNull();
    expect(within(right.container).queryByTestId("tab-pin-toggle")).toBeNull();
    // Close/Pin stay reachable from the tab's overflow menu (open question 3).
    fireEvent.click(within(right.container).getByTestId("tab-menu-button"));
    const labels = within(screen.getByTestId("tab-menu")).getAllByRole("menuitem").map((i) => i.textContent);
    expect(labels).toContain("Close");
    expect(labels).toContain("Pin");
    right.unmount();

    const bottom = strip("bottom", false);
    expect(within(bottom.container).getByTestId("tab-close")).toBeTruthy();
    expect(within(bottom.container).getByTestId("tab-pin-toggle")).toBeTruthy();
    bottom.unmount();

    const dockRight = render(<DockHeader dock="right" label="Inspector" pinned onTogglePin={vi.fn()} onHide={vi.fn()} hidePin />);
    expect(within(dockRight.container).queryByTestId("dock-pin-right")).toBeNull();
    expect(within(dockRight.container).getByTestId("dock-hide-right")).toBeTruthy();
    dockRight.unmount();
    const dockBottom = render(<DockHeader dock="bottom" label="Terminal" pinned onTogglePin={vi.fn()} onHide={vi.fn()} />);
    expect(within(dockBottom.container).getByTestId("dock-pin-bottom")).toBeTruthy();
  });
});
