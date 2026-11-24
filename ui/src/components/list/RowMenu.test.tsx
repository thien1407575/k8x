/** CS-35 S6 acceptance: RowMenu is RBAC-aware, disabled-with-reason, no IPC of its own. RED until 35-6. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RowMenu from "./RowMenu";
import type { Access } from "../../lib/bindings";
import type { AccessVerb, RowAccess } from "../../lib/mutation/rowAccess";
import type { ResourceRef } from "../../lib/mutation/mutation";

const pod: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "kube-system", name: "coredns-1" };
const deployment: ResourceRef = {
  group: "apps",
  version: "v1",
  resource: "deployments",
  namespace: "default",
  name: "web",
};
const configMap: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "default", name: "cfg" };
const node: ResourceRef = { group: "", version: "v1", resource: "nodes", namespace: null, name: "node-1" };

function fakeAccess(answers: Partial<Record<AccessVerb, Access>>) {
  const get = vi.fn<RowAccess["get"]>(async (_c, verb) => answers[verb] ?? "allowed");
  const access: RowAccess = { get, clear: vi.fn() };
  return { access, get };
}

function mount(target: ResourceRef, answers: Partial<Record<AccessVerb, Access>> = {}) {
  const { access, get } = fakeAccess(answers);
  const onAction = vi.fn();
  const onClose = vi.fn();
  render(<RowMenu clusterId="c1" target={target} access={access} onAction={onAction} onClose={onClose} />);
  return { get, onAction, onClose };
}

const item = (a: string) => screen.getByTestId(`row-menu-${a}`);
const disabled = (a: string) => item(a).getAttribute("aria-disabled") === "true";

describe("RowMenu", () => {
  it("renders a menu with menuitems", () => {
    mount(pod);
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(1);
  });

  it("denied delete: aria-disabled with a visible RBAC reason; clicking does nothing", async () => {
    const { onAction } = mount(pod, { delete: "denied" });
    await waitFor(() => expect(disabled("delete")).toBe(true));
    const reason = screen.getByTestId("row-menu-reason-delete");
    expect(reason.textContent).toMatch(/cannot delete pods in kube-system/i);
    expect(reason.textContent).toMatch(/RBAC/);
    fireEvent.click(item("delete"));
    expect(onAction).not.toHaveBeenCalled();
  });

  it("allowed delete: enabled, no reason, click calls onAction", async () => {
    const { onAction, get } = mount(pod, { delete: "allowed" });
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(disabled("delete")).toBe(false));
    expect(screen.queryByTestId("row-menu-reason-delete")).toBeNull();
    fireEvent.click(item("delete"));
    expect(onAction).toHaveBeenCalledWith("delete");
  });

  it("unknown RBAC is fail-open for display: delete stays enabled", async () => {
    const { get } = mount(pod, { delete: "unknown" });
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(disabled("delete")).toBe(false);
  });

  it("Open and Copy name never depend on RBAC", async () => {
    const { onAction } = mount(pod, { delete: "denied" });
    await waitFor(() => expect(disabled("delete")).toBe(true));
    expect(disabled("open")).toBe(false);
    expect(disabled("copyName")).toBe(false);
    fireEvent.click(item("open"));
    expect(onAction).toHaveBeenCalledWith("open");
  });

  it("Deployments: Restart and Scale are offered; a denied Scale is disabled with a reason", async () => {
    mount(deployment, { scale: "denied" });
    await waitFor(() => expect(disabled("scale")).toBe(true));
    expect(screen.getByTestId("row-menu-reason-scale").textContent).toMatch(/cannot scale deployments in default/i);
    expect(disabled("restart")).toBe(false);
  });

  it("notApplicable verbs are omitted (no Restart or Scale on a ConfigMap)", async () => {
    const { get } = mount(configMap, { restart: "notApplicable", scale: "notApplicable" });
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("row-menu-restart")).toBeNull());
    expect(screen.queryByTestId("row-menu-scale")).toBeNull();
    expect(screen.getByTestId("row-menu-delete")).toBeTruthy();
  });

  it("Nodes: Cordon is RBAC-checked; the reason of a cluster-scoped kind has no namespace", async () => {
    mount(node, { cordon: "denied" });
    await waitFor(() => expect(disabled("cordon")).toBe(true));
    const reason = screen.getByTestId("row-menu-reason-cordon").textContent ?? "";
    expect(reason).toMatch(/cannot cordon nodes/i);
    expect(reason).not.toMatch(/ in /);
  });

  it("asks the injected access cache with the cluster id, verb and target (its only data source)", async () => {
    const { get } = mount(pod, {});
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(get).toHaveBeenCalledWith("c1", "delete", pod);
  });

  it("moves focus to the first enabled item, Esc closes, arrows move focus", async () => {
    const { onClose } = mount(pod, { delete: "denied" });
    await waitFor(() => expect(document.activeElement).toBe(item("open")));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getAllByRole("menuitem")[1]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(item("open"));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders cluster text as text, never HTML", () => {
    mount({ ...pod, name: '<img src=x onerror="alert(1)">' });
    expect(document.querySelector("img")).toBeNull();
  });
});
