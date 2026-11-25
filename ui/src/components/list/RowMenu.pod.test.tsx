/**
 * CS-40 acceptance tests (slice 40-3) — the pod row menu: Logs / Shell / Port
 * forward (with per-container and per-port submenus), Open, Copy name, Delete
 * (openspec/changes/cs-40-pod-columns-actions/design.md §4). RED until 40-3.
 *
 * The new props are passed through a `Record<string, unknown>` spread so this
 * file type-checks before they exist; the contract is frozen in design.md §4.1:
 *   pod?: { containers: {name, state}[]; defaultContainer: string | null; ports: PodPort[]; safeCluster: boolean }
 *   onPodAction?: (a: PodMenuAction) => void
 *   PodMenuAction = { kind: "logs"; container?: string } | { kind: "shell"; container: string }
 *                 | { kind: "portQuick"; container: string; port: number } | { kind: "portDialog" }
 * Open / Copy name / Delete keep the existing `onAction` contract.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RowMenu from "./RowMenu";
import type { Access } from "../../lib/bindings";
import type { AccessVerb, RowAccess } from "../../lib/mutation/rowAccess";
import type { ResourceRef } from "../../lib/mutation/mutation";

const POD: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-1" };

type State = "running" | "waiting" | "terminated" | "unknown";
type C = { name: string; state: State };
type Port = { container: string; name?: string | null; port: number; protocol: "TCP" | "UDP" | "SCTP" };
type Model = { containers: C[]; defaultContainer: string | null; ports: Port[]; safeCluster: boolean };

const ONE: Model = {
  containers: [{ name: "app", state: "running" }],
  defaultContainer: "app",
  ports: [{ container: "app", name: "http", port: 8080, protocol: "TCP" }],
  safeCluster: false,
};
const TWO: Model = {
  containers: [
    { name: "app", state: "running" },
    { name: "sidecar", state: "running" },
  ],
  defaultContainer: "app",
  ports: [
    { container: "app", name: "http", port: 8080, protocol: "TCP" },
    { container: "app", name: null, port: 9090, protocol: "TCP" },
    { container: "sidecar", name: "dns-udp", port: 53, protocol: "UDP" },
  ],
  safeCluster: false,
};

function mount(model: Model, answers: Partial<Record<AccessVerb, Access>> = {}) {
  const get = vi.fn<RowAccess["get"]>(async (_c, verb) => answers[verb] ?? "allowed");
  const access: RowAccess = { get, clear: vi.fn() };
  const onPodAction = vi.fn();
  const onAction = vi.fn();
  const onClose = vi.fn();
  const extra: Record<string, unknown> = { pod: model, onPodAction };
  render(<RowMenu clusterId="c1" target={POD} access={access} onAction={onAction} onClose={onClose} {...extra} />);
  return { onPodAction, onAction, onClose };
}

const item = (testId: string) => screen.getByTestId(testId);
const maybe = (testId: string) => screen.queryByTestId(testId);
const disabled = (testId: string) => item(testId).getAttribute("aria-disabled") === "true";
const topLevelIds = () => screen.getAllByRole("menuitem").map((el) => el.getAttribute("data-testid"));

describe("RowMenu — pod menu structure", () => {
  it("guard: without `pod` the generic menu is unchanged (Open, Copy name, Delete)", () => {
    const access: RowAccess = { get: async () => "allowed", clear: vi.fn() };
    render(<RowMenu clusterId="c1" target={POD} access={access} onAction={vi.fn()} onClose={vi.fn()} />);
    expect(topLevelIds()).toEqual(["row-menu-open", "row-menu-copyName", "row-menu-delete"]);
  });

  it("order: Logs, Shell, Port forward, Open, Copy name, Delete", () => {
    mount(ONE);
    expect(topLevelIds()).toEqual([
      "row-menu-logs",
      "row-menu-shell",
      "row-menu-portforward",
      "row-menu-open",
      "row-menu-copyName",
      "row-menu-delete",
    ]);
  });

  it("no declared TCP port (none, or UDP only) → Port forward is omitted", () => {
    mount({ ...ONE, ports: [{ container: "app", port: 53, protocol: "UDP" }] });
    expect(maybe("row-menu-portforward")).toBeNull();
    expect(topLevelIds()).toEqual(["row-menu-logs", "row-menu-shell", "row-menu-open", "row-menu-copyName", "row-menu-delete"]);
  });

  it("Delete is a text item and keeps the RBAC reason when denied", async () => {
    mount(ONE, { delete: "denied" });
    expect(item("row-menu-delete").textContent).toBe("Delete");
    await waitFor(() => expect(disabled("row-menu-delete")).toBe(true));
    expect(screen.getByTestId("row-menu-reason-delete").textContent).toMatch(/RBAC/);
  });

  it("Open / Copy name still use onAction (not onPodAction)", () => {
    const { onAction, onPodAction } = mount(ONE);
    fireEvent.click(item("row-menu-open"));
    expect(onAction).toHaveBeenCalledWith("open");
    fireEvent.click(item("row-menu-copyName"));
    expect(onAction).toHaveBeenLastCalledWith("copyName");
    expect(onPodAction).not.toHaveBeenCalled();
  });

  it("icon-first (#57, needs CS-38 icons): logs / shell / port forward / copy carry their icon", () => {
    mount(ONE);
    expect(item("row-menu-logs").querySelector('[data-icon="logs"]')).not.toBeNull();
    expect(item("row-menu-shell").querySelector('[data-icon="shell"]')).not.toBeNull();
    expect(item("row-menu-portforward").querySelector('[data-icon="port-forward"]')).not.toBeNull();
    expect(item("row-menu-copyName").querySelector('[data-icon="copy"]')).not.toBeNull();
  });
});

describe("RowMenu — Logs", () => {
  it("one main container: a direct item (no submenu); click → logs of the default container", () => {
    const { onPodAction } = mount(ONE);
    expect(item("row-menu-logs").getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(item("row-menu-logs"));
    expect(onPodAction).toHaveBeenCalledWith({ kind: "logs" });
  });

  it("several containers: a submenu with every main container, the default labelled, a status dot each", () => {
    const { onPodAction } = mount({
      ...TWO,
      containers: [...TWO.containers, { name: "job", state: "terminated" }],
    });
    const parent = item("row-menu-logs");
    expect(parent.getAttribute("aria-haspopup")).toBe("menu");
    expect(parent.getAttribute("aria-expanded")).toBe("false");
    expect(maybe("row-menu-logs-app")).toBeNull();
    fireEvent.click(parent);
    expect(parent.getAttribute("aria-expanded")).toBe("true");
    expect(item("row-menu-logs-app").textContent).toContain("app (default)");
    expect(item("row-menu-logs-sidecar").textContent).not.toContain("(default)");
    expect(item("row-menu-logs-app").querySelector('[data-state="running"]')).not.toBeNull();
    expect(item("row-menu-logs-job").querySelector('[data-state="terminated"]')).not.toBeNull();
    // the state is also text for assistive tech (colour is never the only signal)
    expect(item("row-menu-logs-job").textContent).toMatch(/terminated/);
    fireEvent.click(item("row-menu-logs-sidecar"));
    expect(onPodAction).toHaveBeenCalledTimes(1);
    expect(onPodAction).toHaveBeenCalledWith({ kind: "logs", container: "sidecar" });
  });
});

describe("RowMenu — Shell", () => {
  it("one running container: direct; click → that container", () => {
    const { onPodAction } = mount(ONE);
    expect(item("row-menu-shell").getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(item("row-menu-shell"));
    expect(onPodAction).toHaveBeenCalledWith({ kind: "shell", container: "app" });
  });

  it("several running containers: submenu lists ONLY the running ones", () => {
    const { onPodAction } = mount({
      ...TWO,
      containers: [
        { name: "app", state: "running" },
        { name: "init-done", state: "terminated" },
        { name: "stuck", state: "waiting" },
        { name: "job", state: "running" },
      ],
    });
    fireEvent.click(item("row-menu-shell"));
    expect(maybe("row-menu-shell-app")).not.toBeNull();
    expect(maybe("row-menu-shell-job")).not.toBeNull();
    expect(maybe("row-menu-shell-init-done")).toBeNull();
    expect(maybe("row-menu-shell-stuck")).toBeNull();
    fireEvent.click(item("row-menu-shell-job"));
    expect(onPodAction).toHaveBeenCalledWith({ kind: "shell", container: "job" });
  });

  it("exactly one running among several: direct item for that container", () => {
    const { onPodAction } = mount({
      ...TWO,
      containers: [
        { name: "app", state: "waiting" },
        { name: "sidecar", state: "running" },
      ],
    });
    expect(item("row-menu-shell").getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(item("row-menu-shell"));
    expect(onPodAction).toHaveBeenCalledWith({ kind: "shell", container: "sidecar" });
  });

  it("no running container: aria-disabled with a visible reason; click does nothing", () => {
    const { onPodAction } = mount({ ...ONE, containers: [{ name: "app", state: "waiting" }] });
    expect(disabled("row-menu-shell")).toBe(true);
    expect(screen.getByTestId("row-menu-reason-shell").textContent).toMatch(/no running container/i);
    fireEvent.click(item("row-menu-shell"));
    expect(onPodAction).not.toHaveBeenCalled();
  });

  it("safe cluster (#55): aria-disabled + reason, no submenu, no action; Logs and Port forward stay enabled", () => {
    const { onPodAction } = mount({ ...TWO, safeCluster: true });
    expect(disabled("row-menu-shell")).toBe(true);
    expect(item("row-menu-shell").getAttribute("aria-haspopup")).toBeNull();
    expect(screen.getByTestId("row-menu-reason-shell").textContent).toMatch(/safe cluster/i);
    fireEvent.click(item("row-menu-shell"));
    expect(onPodAction).not.toHaveBeenCalled();
    expect(disabled("row-menu-logs")).toBe(false);
    expect(disabled("row-menu-portforward")).toBe(false);
  });
});

describe("RowMenu — Port forward", () => {
  it("submenu = declared TCP ports (UDP excluded); a click quick-forwards that port", () => {
    const { onPodAction } = mount(TWO);
    fireEvent.click(item("row-menu-portforward"));
    expect(item("row-menu-portforward-8080-TCP").textContent).toContain("8080");
    expect(item("row-menu-portforward-8080-TCP").textContent).toContain("http");
    expect(maybe("row-menu-portforward-9090-TCP")).not.toBeNull();
    expect(maybe("row-menu-portforward-53-UDP")).toBeNull();
    fireEvent.click(item("row-menu-portforward-9090-TCP"));
    expect(onPodAction).toHaveBeenCalledTimes(1);
    expect(onPodAction).toHaveBeenCalledWith({ kind: "portQuick", container: "app", port: 9090 });
  });

  it("'Forward…' opens the dialog (no quick forward)", () => {
    const { onPodAction } = mount(TWO);
    fireEvent.click(item("row-menu-portforward"));
    fireEvent.click(item("row-menu-portforward-dialog"));
    expect(onPodAction).toHaveBeenCalledWith({ kind: "portDialog" });
  });
});

describe("RowMenu — submenu keyboard (ArrowRight / ArrowLeft / Esc)", () => {
  it("ArrowRight opens the submenu and focuses its first item; ArrowDown stays inside it and wraps", async () => {
    mount(TWO);
    await waitFor(() => expect(document.activeElement).toBe(item("row-menu-logs")));
    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowRight" });
    expect(item("row-menu-logs").getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(item("row-menu-logs-app"));
    fireEvent.keyDown(item("row-menu-logs-app"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("row-menu-logs-sidecar"));
    fireEvent.keyDown(item("row-menu-logs-sidecar"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("row-menu-logs-app"));
    fireEvent.keyDown(item("row-menu-logs-app"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(item("row-menu-logs-sidecar"));
  });

  it("ArrowLeft closes the submenu, returns focus to its parent item, and does NOT close the menu", async () => {
    const { onClose } = mount(TWO);
    await waitFor(() => expect(document.activeElement).toBe(item("row-menu-logs")));
    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowRight" });
    fireEvent.keyDown(item("row-menu-logs-app"), { key: "ArrowLeft" });
    expect(maybe("row-menu-logs-app")).toBeNull();
    expect(item("row-menu-logs").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(item("row-menu-logs"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Esc inside a submenu closes only the submenu (parent focused); Esc on the top level closes the menu", async () => {
    const { onClose } = mount(TWO);
    await waitFor(() => expect(document.activeElement).toBe(item("row-menu-logs")));
    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowRight" });
    fireEvent.keyDown(item("row-menu-logs-app"), { key: "Escape" });
    expect(maybe("row-menu-logs-app")).toBeNull();
    expect(document.activeElement).toBe(item("row-menu-logs"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(item("row-menu-logs"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("top-level ArrowDown / ArrowUp never walk into submenu items", async () => {
    mount(TWO);
    await waitFor(() => expect(document.activeElement).toBe(item("row-menu-logs")));
    fireEvent.click(item("row-menu-logs")); // open the submenu by pointer, focus stays on the parent
    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("row-menu-shell"));
    fireEvent.keyDown(item("row-menu-shell"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(item("row-menu-logs"));
  });

  it("ArrowRight on an item without a submenu does nothing", async () => {
    mount(ONE);
    await waitFor(() => expect(document.activeElement).toBe(item("row-menu-logs")));
    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(item("row-menu-logs"));
  });
});

describe("RowMenu — untrusted names", () => {
  it("container and port names are text and are looked up by exact test id, never as selectors", () => {
    const evil = 'a"],[data-testid]<img src=x onerror="alert(1)">';
    const { onPodAction } = mount({
      containers: [
        { name: evil, state: "running" },
        { name: "sidecar", state: "running" },
      ],
      defaultContainer: evil,
      ports: [{ container: evil, name: "<b>x</b>", port: 8080, protocol: "TCP" }],
      safeCluster: false,
    });
    fireEvent.click(item("row-menu-logs"));
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("b")).toBeNull();
    fireEvent.click(item(`row-menu-logs-${evil}`));
    expect(onPodAction).toHaveBeenCalledWith({ kind: "logs", container: evil });
  });
});
