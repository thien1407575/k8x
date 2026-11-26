/**
 * CS-49 [red] — complete row menu (openspec/changes/cs-49-dialogs-interactions/design.md §3):
 * Describe, Edit YAML, Port-forward, Evict; destructive Delete last; disabled items carry a
 * reason (#51 protected, #55 safe cluster via the `blocked` prop); one port-forward entry on pods.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RowMenu, { type PodMenuModel } from "./RowMenu";
import type { RowAccess } from "../../lib/mutation/rowAccess";
import type { ResourceRef } from "../../lib/mutation/mutation";

const deployment: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "default", name: "web" };
const service: ResourceRef = { group: "", version: "v1", resource: "services", namespace: "default", name: "web" };
const pod: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "default", name: "web-0" };

const access: RowAccess = { get: vi.fn(async () => "allowed" as const), clear: vi.fn() };

type Extra = Partial<React.ComponentProps<typeof RowMenu>>;
function mount(target: ResourceRef, extra: Extra = {}) {
  const onAction = vi.fn();
  const onPodAction = vi.fn();
  render(
    <RowMenu clusterId="c1" target={target} access={access} onAction={onAction} onClose={() => undefined} onPodAction={onPodAction} {...extra} />,
  );
  return { onAction, onPodAction };
}

/** `row-menu-<action>` ids of the top-level menu items, in DOM order. */
const order = () =>
  screen
    .getAllByRole("menuitem")
    .map((el) => el.getAttribute("data-testid") ?? "")
    .filter((id) => id.startsWith("row-menu-") && !id.startsWith("row-menu-reason"));

describe("RowMenu CS-49 — complete item set and order", () => {
  it("workload: Open, Describe, Edit YAML, Restart, Scale, Copy name, Delete (last)", () => {
    mount(deployment);
    expect(order()).toEqual([
      "row-menu-open",
      "row-menu-describe",
      "row-menu-editYaml",
      "row-menu-restart",
      "row-menu-scale",
      "row-menu-copyName",
      "row-menu-delete",
    ]);
  });

  it("service: Port-forward sits between Edit YAML and Copy name", () => {
    mount(service);
    expect(order()).toEqual([
      "row-menu-open",
      "row-menu-describe",
      "row-menu-editYaml",
      "row-menu-portForward",
      "row-menu-copyName",
      "row-menu-delete",
    ]);
  });

  it("pod (no pod model): Evict appears before Copy name only when the host enables it", () => {
    mount(pod, { evict: true });
    expect(order()).toEqual([
      "row-menu-open",
      "row-menu-describe",
      "row-menu-editYaml",
      "row-menu-portForward",
      "row-menu-evict",
      "row-menu-copyName",
      "row-menu-delete",
    ]);
  });

  it("pod without evict capability omits Evict", () => {
    mount(pod);
    expect(screen.queryByTestId("row-menu-evict")).toBeNull();
  });

  it("new items call onAction with their action name", () => {
    const { onAction } = mount(service);
    for (const a of ["describe", "editYaml", "portForward"]) {
      fireEvent.click(screen.getByTestId(`row-menu-${a}`));
      expect(onAction).toHaveBeenLastCalledWith(a);
    }
  });
});

describe("RowMenu CS-49 — Delete is destructive and last", () => {
  it("is marked destructive, preceded by a separator, and is the last menuitem", () => {
    mount(deployment);
    const del = screen.getByTestId("row-menu-delete");
    expect(del.getAttribute("data-destructive")).toBe("true");
    expect(del.className).toMatch(/text-err/);
    const items = screen.getAllByRole("menuitem");
    expect(items[items.length - 1]).toBe(del);
    expect(del.parentElement?.previousElementSibling?.getAttribute("role")).toBe("separator");
  });

  it("other items are not destructive", () => {
    mount(deployment);
    expect(screen.getByTestId("row-menu-restart").getAttribute("data-destructive")).not.toBe("true");
  });
});

describe("RowMenu CS-49 — disabled items carry a reason (#51, #55)", () => {
  it("`blocked` disables the item, shows the reason, links it by aria-describedby, and ignores clicks", async () => {
    const { onAction } = mount(deployment, {
      blocked: { delete: "Protected namespace: delete is disabled", editYaml: "Safe cluster: writes are disabled" },
    });
    await waitFor(() => expect(screen.getByTestId("row-menu-delete").getAttribute("aria-disabled")).toBe("true"));
    const reason = screen.getByTestId("row-menu-reason-delete");
    expect(reason.textContent).toBe("Protected namespace: delete is disabled");
    expect(screen.getByTestId("row-menu-delete").getAttribute("aria-describedby")).toBe(reason.id);
    expect(reason.id).not.toBe("");
    fireEvent.click(screen.getByTestId("row-menu-delete"));
    fireEvent.click(screen.getByTestId("row-menu-editYaml"));
    expect(onAction).not.toHaveBeenCalled();
  });

  it("a blocked reason wins over RBAC, and reads (Open, Describe, Copy name) stay enabled", () => {
    const { onAction } = mount(deployment, { blocked: { delete: "reason", restart: "reason", scale: "reason", editYaml: "reason" } });
    for (const a of ["open", "describe", "copyName"]) {
      expect(screen.getByTestId(`row-menu-${a}`).getAttribute("aria-disabled")).not.toBe("true");
    }
    fireEvent.click(screen.getByTestId("row-menu-describe"));
    expect(onAction).toHaveBeenCalledWith("describe");
  });
});

describe("RowMenu CS-49 — one port-forward entry on a pod", () => {
  const model: PodMenuModel = {
    containers: [{ name: "api", state: "running" }],
    defaultContainer: "api",
    ports: [
      { container: "api", name: "http", port: 8080, protocol: "TCP" },
      { container: "api", name: "metrics", port: 9090, protocol: "TCP" },
    ],
    safeCluster: false,
  };

  it("is a plain item (no submenu) that opens the dialog; no quick ports, no `Forward…` row", () => {
    const { onPodAction } = mount(pod, { pod: model });
    const item = screen.getByTestId("row-menu-portforward");
    expect(item.getAttribute("aria-haspopup")).toBeNull();
    expect(screen.queryByTestId("row-menu-portforward-8080-TCP")).toBeNull();
    expect(screen.queryByTestId("row-menu-portforward-dialog")).toBeNull();
    fireEvent.click(item);
    expect(onPodAction).toHaveBeenCalledWith({ kind: "portDialog" });
  });

  it("the generic `portForward` item is not added next to the pod one (no duplicate)", () => {
    mount(pod, { pod: model });
    expect(screen.queryByTestId("row-menu-portForward")).toBeNull();
  });
});
