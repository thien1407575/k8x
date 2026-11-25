/** CS-37 37-3b: write controls on a safe cluster are disabled with the one reason + Settings link. */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ipcErrorCopy } from "../../lib/ipcErrorCopy";
import { SAFE_REASON } from "../../lib/safeCluster/writeGate";
import NewTerminalButton from "../shell/NewTerminalButton";
import ResourceActions from "./ResourceActions";

const target = { group: "apps", version: "v1", resource: "deployments", namespace: "ns", name: "api" };
const allowAll = () => Promise.resolve({ delete: "allowed", scale: "allowed", restart: "allowed" } as never);

describe("safe cluster gating", () => {
  it("ResourceActions: buttons stay, aria-disabled, never call onAction, one reason + link", async () => {
    const onAction = vi.fn();
    const onOpenClusters = vi.fn();
    render(
      <ResourceActions
        clusterId="c"
        target={target}
        checkAccess={allowAll}
        onAction={onAction}
        safeCluster
        onOpenClusters={onOpenClusters}
      />,
    );
    const del = await screen.findByTestId("resource-action-delete");
    expect(del.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(del);
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByTestId("safe-reason").textContent).toContain(SAFE_REASON);
    expect(del.getAttribute("aria-describedby")).toBe(screen.getByTestId("safe-reason").id);
    fireEvent.click(screen.getByTestId("safe-reason-link"));
    expect(onOpenClusters).toHaveBeenCalledTimes(1);
  });

  it("ResourceActions: not safe keeps the old behaviour", async () => {
    const onAction = vi.fn();
    render(<ResourceActions clusterId="c" target={target} checkAccess={allowAll} onAction={onAction} />);
    const del = await screen.findByTestId("resource-action-delete");
    expect(del.getAttribute("aria-disabled")).toBeNull();
    expect(screen.queryByTestId("safe-reason")).toBeNull();
  });

  it("NewTerminalButton: safe does not open a terminal", () => {
    const onClick = vi.fn();
    render(<NewTerminalButton onClick={onClick} disabled={false} shortcut="Ctrl+`" safeCluster />);
    const b = screen.getByTestId("new-terminal-button");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("ipcErrorCopy maps safeCluster to refusalText, never .message", () => {
    const text = ipcErrorCopy(
      { kind: "safeCluster", contextName: "eks-PRD", reason: "flagged", message: "SECRET TEXT" },
      "batch",
    );
    expect(text).toBe("Refused: eks-PRD is a safe cluster (read-only). Nothing was sent to the cluster.");
  });
});
