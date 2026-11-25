/**
 * cs-38 [red] acceptance — per-area conversion checks (DECISIONS #57;
 * design.md section 4). Planner-owned — READ-ONLY for implementers.
 *
 * Converted buttons: exact accessible name kept, one decorative icon, NO visible
 * text. Kept-text buttons: text still there. Areas covered in this pass: shell
 * (slice 38-2), lists (38-3), inspector rows and port-forward (38-4). The
 * App.tsx toolbar and the Logs/Helm/YAML/Settings areas get their render tests
 * from the planner at slice start (tasks.md OQ-7).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import PodsTable from "../PodsTable";
import PodsColumnsMenu from "../PodsColumnsMenu";
import FilterBar from "../FilterBar";
import ResourceActions from "../mutation/ResourceActions";
import NewTerminalButton from "../shell/NewTerminalButton";
import MainSplit, { type MainSplitProps } from "../shell/MainSplit";
import InspectorFrame, { type InspectorFrameProps } from "../inspector/frame/InspectorFrame";
import PortForwardList from "../portForward/PortForwardList";
import { MOCK_PODS } from "../../lib/mock-data";
import type { MutationAccess, ResourceRef } from "../../lib/mutation/mutation";
import type { PortForwardInfo } from "../../lib/portForward/portForward";

/** Icon-only: name kept, one decorative icon, no text node, 24 px tokens. */
function expectIconOnly(btn: HTMLElement, name: string | RegExp, icon: string): void {
  expect(btn.tagName).toBe("BUTTON");
  const label = btn.getAttribute("aria-label");
  expect(label, "aria-label").not.toBeNull();
  if (typeof name === "string") expect(label).toBe(name);
  else expect(label).toMatch(name);
  expect(btn.getAttribute("title") ?? "", "title tooltip").not.toBe("");
  expect(btn.textContent, "no visible text").toBe("");
  const svgs = btn.querySelectorAll("svg");
  expect(svgs).toHaveLength(1);
  expect(svgs[0].getAttribute("data-icon")).toBe(icon);
  expect(svgs[0].getAttribute("aria-hidden")).toBe("true");
  const t = (btn.getAttribute("class") ?? "").split(/\s+/);
  expect(t).toEqual(expect.arrayContaining(["h-6", "w-6", "focus-visible:ring-2"]));
}

describe("cs-38 shell (slice 38-2)", () => {
  it("NewTerminalButton is icon-only: name, shortcut tooltip, aria-keyshortcuts kept", () => {
    render(<NewTerminalButton onClick={() => undefined} disabled={false} shortcut="Ctrl+`" />);
    const btn = screen.getByTestId("new-terminal-button");
    expectIconOnly(btn, "New terminal", "terminal");
    expect(btn.getAttribute("title")).toBe("New terminal (Ctrl+`)");
    expect(btn.getAttribute("aria-keyshortcuts")).toBe("Ctrl+`");
    expect(screen.getByRole("button", { name: "New terminal" })).toBe(btn);
  });

  it("MainSplit Unsplit is icon-only and still calls onUnsplit", () => {
    const onUnsplit = vi.fn();
    const props: MainSplitProps = {
      split: { orientation: "horizontal", ratio: 500 },
      renderGroup: (group) => <div>content {group}</div>,
      secondaryEmpty: true,
      onRatioChange: vi.fn(),
      onUnsplit,
    };
    render(<MainSplit {...props} />);
    const two = screen.getByRole("region", { name: "Main group 2" });
    const btn = within(two).getByRole("button", { name: "Unsplit" });
    expectIconOnly(btn, "Unsplit", "unsplit");
    fireEvent.click(btn);
    expect(onUnsplit).toHaveBeenCalledTimes(1);
  });
});

describe("cs-38 lists (slice 38-3)", () => {
  it("FilterBar Copy as kubectl is icon-only (test id and name kept)", () => {
    render(
      <FilterBar
        appliedText="nginx"
        onApply={() => undefined}
        onClear={() => undefined}
        kubectlTarget={{ context: "example-ctx", namespace: "shop" }}
      />,
    );
    const btn = screen.getByTestId("copy-kubectl");
    expectIconOnly(btn, "Copy as kubectl", "copy");
    expect(screen.getByRole("button", { name: "Copy as kubectl" })).toBe(btn);
  });

  it("PodsTable row Logs button is icon-only and keeps its per-pod name", () => {
    const pods = MOCK_PODS.slice(0, 2);
    const onOpenLogs = vi.fn();
    render(<PodsTable pods={pods} onOpenLogs={onOpenLogs} />);
    const btn = screen.getByRole("button", { name: `Logs for ${pods[1].name}` });
    expectIconOnly(btn, `Logs for ${pods[1].name}`, "logs");
    fireEvent.click(btn);
    expect(onOpenLogs).toHaveBeenCalledTimes(1);
  });

  it("Columns keeps its visible text (menu opener, K7)", () => {
    render(<PodsColumnsMenu columns={{ hidden: [] }} available={["status", "name", "age"]} onChange={() => undefined} />);
    const btn = screen.getByTestId("pods-columns-button");
    expect(btn.textContent).toContain("Columns");
    expect(btn.querySelector("svg")).toBeNull();
  });

  const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "api" };
  const ALLOWED: MutationAccess = { delete: "allowed", scale: "allowed", restart: "allowed" };

  it("Delete… / Scale… / Restart… keep their text and gain an icon (OQ-1)", async () => {
    const onAction = vi.fn();
    render(<ResourceActions clusterId="c1" target={DEPLOY} checkAccess={async () => ALLOWED} onAction={onAction} />);
    await waitFor(() => expect((screen.getByTestId("resource-action-delete") as HTMLButtonElement).disabled).toBe(false));
    for (const [kind, text, icon] of [
      ["delete", "Delete…", "delete"],
      ["scale", "Scale…", "scale"],
      ["restart", "Restart…", "restart"],
    ] as const) {
      const btn = screen.getByTestId(`resource-action-${kind}`);
      expect(btn.textContent).toBe(text);
      expect(btn.querySelector(`svg[data-icon="${icon}"][aria-hidden="true"]`)).not.toBeNull();
      expect(screen.getByRole("button", { name: text })).toBe(btn);
    }
    fireEvent.click(screen.getByTestId("resource-action-scale"));
    expect(onAction).toHaveBeenCalledWith("scale");
  });

  it("safe cluster: the three launchers stay aria-disabled, described by the reason, and only nudge", async () => {
    const onAction = vi.fn();
    render(
      <ResourceActions clusterId="c1" target={DEPLOY} checkAccess={async () => ALLOWED} onAction={onAction} safeCluster />,
    );
    const reason = await screen.findByTestId("safe-reason");
    for (const kind of ["delete", "scale", "restart"]) {
      const btn = screen.getByTestId(`resource-action-${kind}`);
      expect(btn.getAttribute("aria-disabled")).toBe("true");
      expect(btn.getAttribute("aria-describedby")).toBe(reason.id);
      expect(btn.querySelector("svg[data-icon]")).not.toBeNull();
      fireEvent.click(btn);
    }
    expect(onAction).not.toHaveBeenCalled();
    expect(await screen.findByText("Safe cluster: read-only.")).toBeTruthy();
  });
});

describe("cs-38 inspector rows and port-forward (slice 38-4)", () => {
  function setupFrame(over: Partial<InspectorFrameProps> = {}) {
    const props: InspectorFrameProps = {
      idPrefix: "inspector",
      ariaLabel: "Inspector · pod/web-1",
      kindLabel: "Pod",
      name: "web-1",
      sections: [{ id: "containers", title: "Containers" }],
      state: { kind: "ready" },
      onRefresh: vi.fn(),
      onCopyName: vi.fn(),
      onClose: vi.fn(),
      onJump: vi.fn(),
      menu: <button role="menuitem">Delete</button>,
      summary: <span>SUMMARY</span>,
      children: <div>BODY</div>,
      ...over,
    };
    render(<InspectorFrame {...props} />);
    return props;
  }

  it("Inspector header Copy name is icon-only and still copies", () => {
    const p = setupFrame();
    const btn = screen.getByTestId("inspector-copy-name");
    expectIconOnly(btn, "Copy name", "copy");
    fireEvent.click(btn);
    expect(p.onCopyName).toHaveBeenCalledTimes(1);
  });

  it("Inspector error Retry keeps its text (K1)", () => {
    const onRetry = vi.fn();
    setupFrame({ ariaLabel: "x-error", state: { kind: "error", message: "boom", onRetry } });
    const retry = within(screen.getByRole("region", { name: "x-error" })).getByRole("button", { name: "Retry" });
    expect(retry.textContent).toBe("Retry");
    expect(retry.querySelector("svg")).toBeNull();
  });

  const INFO: PortForwardInfo = {
    forwardId: "f-1",
    clusterId: "example-ctx",
    namespace: "shop",
    pod: "web-0",
    remotePort: 8080,
    localPort: 49152,
    localAddress: "127.0.0.1:49152",
    activeConnections: 2,
    totalConnections: 14,
    rejectedConnections: 0,
    connectionErrors: 1,
    bytesToPod: 1200,
    bytesFromPod: 48000,
  };
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });

  it("PortForwardList Copy address / Stop / Dismiss are icon-only; Copy keeps its state names", async () => {
    const onStop = vi.fn();
    const onDismiss = vi.fn();
    const ended = { info: { ...INFO, forwardId: "f-9", pod: "db-0" }, reason: { kind: "podNotFound" } } as const;
    render(<PortForwardList forwards={[INFO]} ended={[ended]} onStop={onStop} onDismiss={onDismiss} />);
    const copy = screen.getByRole("button", { name: "Copy address" });
    expectIconOnly(copy, "Copy address", "copy");
    fireEvent.click(copy);
    const copied = await screen.findByRole("button", { name: /Copied/ });
    expect(copied.textContent).toBe("");
    expect(copied.querySelector('svg[data-icon="check"]')).not.toBeNull();
    const stop = screen.getByRole("button", { name: "Stop" });
    expectIconOnly(stop, "Stop", "stop");
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledWith("f-1");
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    expectIconOnly(dismiss, "Dismiss", "close");
    fireEvent.click(dismiss);
    expect(onDismiss).toHaveBeenCalledWith("f-9");
  });

  it("a refused clipboard write renames the button Copy failed (error icon, still no text)", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(<PortForwardList forwards={[INFO]} ended={[]} onStop={vi.fn()} onDismiss={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    const failed = await screen.findByRole("button", { name: /Copy failed/ });
    expect(failed.textContent).toBe("");
    expect(failed.querySelector('svg[data-icon="error"]')).not.toBeNull();
  });
});
