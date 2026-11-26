/**
 * CS-22-4 implementer tests — NodeActions (RBAC-aware Cordon… / Uncordon… /
 * Drain… toolbar buttons) and CordonDialog (Confirm-only cordon/uncordon via
 * the CS-12 MutationDialog shell). Behaviour: approved ui-ux.md §1/§4/§6,
 * feature.md §4.3/§5; helpers pinned by workload.test.ts (READ-ONLY).
 * `checkAccess` / `prepare` / `execute` are injected fakes; nothing reaches IPC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import NodeActions, { CordonDialog } from "./NodeActions";
import type { MutationDone, MutationPlan } from "../../lib/mutation/mutation";
import { WORKLOAD_NEEDS_DESKTOP, nodeTarget, type OpsAccess } from "../../lib/workload/workload";

const NODE = nodeTarget("node-a.example.com");
const ACCESS_OK: OpsAccess = { undo: "notApplicable", cordon: "allowed", drain: "allowed" };

const btn = (kind: string) => screen.queryByTestId(`node-action-${kind}`) as HTMLButtonElement | null;

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("NodeActions", () => {
  it("a schedulable node gets Cordon… + Drain… (in order), enabled once access is allowed; click reports the action", async () => {
    const checkAccess = vi.fn(async () => ACCESS_OK);
    const onAction = vi.fn();
    render(<NodeActions clusterId="c1" target={NODE} unschedulable={false} checkAccess={checkAccess} onAction={onAction} />);
    expect([btn("cordon"), btn("uncordon"), btn("drain")].map((b) => b?.textContent ?? null)).toEqual([
      "Cordon…",
      null,
      "Drain…",
    ]);
    expect(btn("cordon")?.disabled).toBe(true); // pending check
    await waitFor(() => expect(btn("cordon")?.disabled).toBe(false));
    expect(btn("drain")?.disabled).toBe(false);
    fireEvent.click(btn("cordon") as HTMLButtonElement);
    expect(onAction).toHaveBeenCalledWith("cordon");
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(checkAccess).toHaveBeenCalledWith("c1", NODE);
    expect(screen.queryByTestId("node-actions-unverified")).toBeNull();
  });

  it("a cordoned node gets Uncordon… + Drain…; an unknown state offers both toggles", async () => {
    const { unmount } = render(
      <NodeActions clusterId="c1" target={NODE} unschedulable={true} checkAccess={async () => ACCESS_OK} onAction={() => undefined} />,
    );
    await waitFor(() => expect(btn("uncordon")?.disabled).toBe(false));
    expect([btn("cordon"), btn("uncordon"), btn("drain")].map((b) => b?.textContent ?? null)).toEqual([
      null,
      "Uncordon…",
      "Drain…",
    ]);
    unmount();
    render(
      <NodeActions clusterId="c1" target={NODE} unschedulable={null} checkAccess={async () => ACCESS_OK} onAction={() => undefined} />,
    );
    await waitFor(() => expect(btn("cordon")?.disabled).toBe(false));
    expect([btn("cordon"), btn("uncordon"), btn("drain")].map((b) => b?.textContent ?? null)).toEqual([
      "Cordon…",
      "Uncordon…",
      "Drain…",
    ]);
  });

  it("denied actions are disabled with their visible static reason; clicks do nothing", async () => {
    const access: OpsAccess = { undo: "notApplicable", cordon: "denied", drain: "denied" };
    const onAction = vi.fn();
    render(<NodeActions clusterId="c1" target={NODE} unschedulable={false} checkAccess={async () => access} onAction={onAction} />);
    await waitFor(() => expect(screen.queryByTestId("node-action-cordon-reason")).toBeTruthy());
    expect(btn("cordon")?.disabled).toBe(true);
    expect(btn("drain")?.disabled).toBe(true);
    expect(screen.getByTestId("node-action-cordon-reason").textContent).toBe("Not allowed: RBAC denies patch nodes");
    expect(screen.getByTestId("node-action-drain-reason").textContent).toBe(
      "Not allowed: RBAC denies patch nodes, list pods, create pods/eviction",
    );
    expect(btn("cordon")?.getAttribute("aria-describedby")).toBe("node-action-cordon-reason");
    fireEvent.click(btn("cordon") as HTMLButtonElement);
    fireEvent.click(btn("drain") as HTMLButtonElement);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("unknown or failed checks fail open with a note", async () => {
    const access: OpsAccess = { undo: "notApplicable", cordon: "unknown", drain: "allowed" };
    const { unmount } = render(
      <NodeActions clusterId="c1" target={NODE} unschedulable={false} checkAccess={async () => access} onAction={() => undefined} />,
    );
    await waitFor(() => expect(btn("cordon")?.disabled).toBe(false));
    expect(screen.getByTestId("node-actions-unverified")).toBeTruthy();
    unmount();
    render(
      <NodeActions
        clusterId="c1"
        target={NODE}
        unschedulable={false}
        checkAccess={async () => {
          throw { kind: "invalid", message: "boom" };
        }}
        onAction={() => undefined}
      />,
    );
    await waitFor(() => expect(btn("cordon")?.disabled).toBe(false));
    expect(screen.getByTestId("node-actions-unverified")).toBeTruthy();
  });

  it("a target with no ops renders nothing and never checks access", () => {
    const checkAccess = vi.fn(async () => ACCESS_OK);
    const { container } = render(
      <NodeActions
        clusterId="c1"
        target={{ group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-0" }}
        checkAccess={checkAccess}
        onAction={() => undefined}
      />,
    );
    expect(container.innerHTML).toBe("");
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it("mock mode: buttons disabled with the desktop note, no access IPC", () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    const checkAccess = vi.fn(async () => ACCESS_OK);
    render(<NodeActions clusterId="c1" target={NODE} unschedulable={false} checkAccess={checkAccess} onAction={() => undefined} />);
    expect(btn("cordon")?.disabled).toBe(true);
    expect(btn("drain")?.disabled).toBe(true);
    expect(screen.getByTestId("node-actions-mock").textContent).toBe(WORKLOAD_NEEDS_DESKTOP);
    expect(checkAccess).not.toHaveBeenCalled();
  });
});

describe("CordonDialog (MutationDialog shell, Confirm-only)", () => {
  function plan(action: MutationPlan["action"]): MutationPlan {
    return {
      confirmId: "c-1",
      action,
      kind: "Node",
      namespace: "",
      name: "node-a.example.com",
      controller: null,
      currentReplicas: null,
      terminating: false,
      expiresInSecs: 120,
    };
  }

  it("cordon: heading, summary, blast lines, no phrase field; Confirm executes the ticket; done sentence", async () => {
    const prepare = vi.fn(async () => plan({ type: "cordon" }));
    const done: MutationDone = { action: { type: "cordon" }, namespace: "", name: "node-a.example.com" };
    const execute = vi.fn(async () => done);
    const onDone = vi.fn();
    render(
      <CordonDialog
        clusterId="c1"
        contextName="staging-eu"
        node="node-a.example.com"
        kind="cordon"
        prepare={prepare}
        execute={execute}
        onClose={() => undefined}
        onDone={onDone}
      />,
    );
    expect(screen.getByTestId("mutation-dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Cordon Node");
    // preparing: Confirm disabled, skeleton, aria-busy
    expect((screen.getByTestId("mutation-confirm") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("mutation-confirm").textContent).toBe("Preparing…");
    await waitFor(() => expect(screen.getByTestId("mutation-summary").textContent).toBe(
      "Cordon node node-a.example.com on context staging-eu",
    ));
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith({
      clusterId: "c1",
      target: nodeTarget("node-a.example.com"),
      action: { type: "cordon" },
    });
    expect(screen.queryByTestId("mutation-confirm-phrase")).toBeNull();
    const blast = Array.from(screen.getByTestId("mutation-blast").querySelectorAll("li")).map((li) => li.textContent);
    expect(blast).toEqual([
      "New pods will not be scheduled on this node",
      "Pods already running on it are not affected",
    ]);
    expect(screen.getByTestId("mutation-dialog").textContent).toContain(
      "Checked with a server dry-run. Review expires 120 s after preparing.",
    );
    const confirm = screen.getByTestId("mutation-confirm") as HTMLButtonElement;
    expect(confirm.textContent).toBe("Cordon");
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(screen.getByTestId("mutation-confirm").textContent).toBe("Cordoning…");
    expect((screen.getByTestId("mutation-cancel") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toBe("Node node-a.example.com is cordoned."));
    expect(execute).toHaveBeenCalledWith({ clusterId: "c1", confirmId: "c-1" });
    expect(onDone).toHaveBeenCalledWith(done);
    expect(screen.queryByTestId("mutation-confirm")).toBeNull();
    expect(screen.getByTestId("mutation-close")).toBeTruthy();
  });

  it("uncordon: heading, summary, blast line and done sentence", async () => {
    const prepare = vi.fn(async () => plan({ type: "uncordon" }));
    const execute = vi.fn(async (): Promise<MutationDone> => ({ action: { type: "uncordon" }, namespace: "", name: "node-a.example.com" }));
    render(
      <CordonDialog
        clusterId="c1"
        contextName="staging-eu"
        node="node-a.example.com"
        kind="uncordon"
        prepare={prepare}
        execute={execute}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Uncordon Node");
    await waitFor(() => expect(screen.getByTestId("mutation-summary").textContent).toBe(
      "Uncordon node node-a.example.com on context staging-eu",
    ));
    const blast = Array.from(screen.getByTestId("mutation-blast").querySelectorAll("li")).map((li) => li.textContent);
    expect(blast).toEqual(["The node accepts new pods again"]);
    fireEvent.click(screen.getByTestId("mutation-confirm"));
    await waitFor(() => expect(screen.getByTestId("mutation-status").textContent).toBe(
      "Node node-a.example.com is schedulable again.",
    ));
  });

  it("prepare failure shows the static alert without Retry (non-retryable); nothing executes", async () => {
    const prepare = vi.fn(async (): Promise<MutationPlan> => {
      throw { kind: "k8s", code: "forbidden", message: "forbidden", hint: "needs patch nodes" };
    });
    const execute = vi.fn();
    render(
      <CordonDialog
        clusterId="c1"
        contextName="staging-eu"
        node="node-a.example.com"
        kind="cordon"
        prepare={prepare}
        execute={execute}
        onClose={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("mutation-error")).toBeTruthy());
    expect(screen.getByTestId("mutation-error").getAttribute("role")).toBe("alert");
    expect(screen.queryByTestId("mutation-retry")).toBeNull();
    expect(screen.getByTestId("mutation-close")).toBeTruthy();
    expect(execute).not.toHaveBeenCalled();
  });
});
