/** CS-37 37-3b.2: RolloutButton / RolloutPanel undo / NodeActions on a safe cluster: aria-disabled, one reason + link, click only announces. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import RolloutPanel, { RolloutButton } from "./RolloutPanel";
import NodeActions from "./NodeActions";
import { SAFE_ANNOUNCE, SAFE_REASON } from "../../lib/safeCluster/writeGate";
import { nodeTarget, type OpsAccess, type ResourceRef } from "../../lib/workload/workload";

const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "shop-api" };
const NODE = nodeTarget("node-a.example.com");
const REV = { revision: 3, created: "2026-11-12T14:03:00Z", images: ["api:1.8.3"], changeCause: null, current: false };
const STATUS = {
  phase: "complete",
  message: "ok",
  generation: 1,
  observedGeneration: 1,
  desired: 1,
  updated: 1,
  ready: 1,
  available: 1,
} as never;

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("workload write surfaces on a safe cluster", () => {
  it("RolloutButton: aria-disabled, click only announces, one reason + link", () => {
    const onClick = vi.fn();
    const onOpenClusters = vi.fn();
    render(<RolloutButton onClick={onClick} safeCluster onOpenClusters={onOpenClusters} />);
    const b = screen.getByTestId("rollout-open");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe(SAFE_ANNOUNCE);
    expect(screen.getAllByTestId("safe-reason")).toHaveLength(1);
    expect(screen.getByTestId("safe-reason").textContent).toContain(SAFE_REASON);
    expect(b.getAttribute("aria-describedby")).toBe(screen.getByTestId("safe-reason").id);
    fireEvent.click(screen.getByTestId("safe-reason-link"));
    expect(onOpenClusters).toHaveBeenCalledTimes(1);
  });

  it("RolloutButton: not safe keeps the old behaviour", () => {
    const onClick = vi.fn();
    render(<RolloutButton onClick={onClick} />);
    const b = screen.getByTestId("rollout-open");
    expect(b.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("safe-reason")).toBeNull();
  });

  it("RolloutPanel: Undo to never calls onUndo, one reason + link", async () => {
    const onUndo = vi.fn();
    const onOpenClusters = vi.fn();
    const access: OpsAccess = { undo: "allowed", cordon: "notApplicable", drain: "notApplicable" };
    render(
      <RolloutPanel
        clusterId="c1"
        target={DEPLOY}
        onClose={vi.fn()}
        onUndo={onUndo}
        loadStatus={async () => STATUS}
        loadHistory={async () => ({ revisions: [REV], truncated: false })}
        checkAccess={async () => access}
        safeCluster
        onOpenClusters={onOpenClusters}
      />,
    );
    const undo = await screen.findByTestId("rollout-undo-3");
    expect(undo.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(undo);
    expect(onUndo).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("safe-reason")).toHaveLength(1);
    expect(undo.getAttribute("aria-describedby")).toBe(screen.getByTestId("safe-reason").id);
    fireEvent.click(screen.getByTestId("safe-reason-link"));
    expect(onOpenClusters).toHaveBeenCalledTimes(1);
  });

  it("NodeActions: every button aria-disabled, never calls onAction, one reason + link", async () => {
    const onAction = vi.fn();
    const onOpenClusters = vi.fn();
    const access: OpsAccess = { undo: "notApplicable", cordon: "allowed", drain: "allowed" };
    render(
      <NodeActions
        clusterId="c1"
        target={NODE}
        unschedulable={false}
        checkAccess={async () => access}
        onAction={onAction}
        safeCluster
        onOpenClusters={onOpenClusters}
      />,
    );
    const cordon = await screen.findByTestId("node-action-cordon");
    const drain = screen.getByTestId("node-action-drain");
    for (const b of [cordon, drain]) {
      expect(b.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(b);
    }
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("safe-reason")).toHaveLength(1);
    expect(cordon.getAttribute("aria-describedby")).toBe(screen.getByTestId("safe-reason").id);
    fireEvent.click(screen.getByTestId("safe-reason-link"));
    expect(onOpenClusters).toHaveBeenCalledTimes(1);
  });
});
