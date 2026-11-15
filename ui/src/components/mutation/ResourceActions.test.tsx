/**
 * CS-12-2 acceptance — ResourceActions (RBAC-aware Delete… / Scale… /
 * Restart… buttons; ui-shell D6; openspec/changes/cs-12-mutations/design.md
 * §4.4). Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResourceActions from "./ResourceActions";
import type { MutationAccess, ResourceRef } from "../../lib/mutation/mutation";

const POD: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-0" };
const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "api" };

const btn = (kind: string) => screen.queryByTestId(`resource-action-${kind}`) as HTMLButtonElement | null;

describe("ResourceActions", () => {
  it("a pod gets only Delete…, enabled once access is allowed; click reports the action", async () => {
    const access: MutationAccess = { delete: "allowed", scale: "notApplicable", restart: "notApplicable" };
    const checkAccess = vi.fn(async () => access);
    const onAction = vi.fn();
    render(<ResourceActions clusterId="c1" target={POD} checkAccess={checkAccess} onAction={onAction} />);
    expect(btn("delete")?.textContent).toBe("Delete…");
    expect(btn("delete")?.disabled).toBe(true); // pending check
    expect(btn("scale")).toBeNull();
    expect(btn("restart")).toBeNull();
    await waitFor(() => expect(btn("delete")?.disabled).toBe(false));
    fireEvent.click(btn("delete") as HTMLButtonElement);
    expect(onAction).toHaveBeenCalledWith("delete");
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(checkAccess).toHaveBeenCalledWith("c1", POD);
    expect(screen.queryByTestId("resource-actions-unverified")).toBeNull();
  });

  it("a denied action is disabled with its visible static reason (never hidden)", async () => {
    const access: MutationAccess = { delete: "allowed", scale: "denied", restart: "allowed" };
    const onAction = vi.fn();
    render(<ResourceActions clusterId="c1" target={DEPLOY} checkAccess={async () => access} onAction={onAction} />);
    await waitFor(() => expect(btn("delete")?.disabled).toBe(false));
    expect([btn("delete"), btn("scale"), btn("restart")].map((b) => b?.textContent)).toEqual([
      "Delete…",
      "Scale…",
      "Restart…",
    ]);
    expect(btn("scale")?.disabled).toBe(true);
    expect(btn("restart")?.disabled).toBe(false);
    expect(screen.getByTestId("resource-action-scale-reason").textContent).toBe(
      "Not allowed: RBAC denies patch deployments/scale in namespace shop",
    );
    fireEvent.click(btn("scale") as HTMLButtonElement);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("unknown or failed checks fail open with a note", async () => {
    const access: MutationAccess = { delete: "unknown", scale: "allowed", restart: "allowed" };
    const { unmount } = render(
      <ResourceActions clusterId="c1" target={DEPLOY} checkAccess={async () => access} onAction={() => undefined} />,
    );
    await waitFor(() => expect(btn("delete")?.disabled).toBe(false));
    expect(screen.getByTestId("resource-actions-unverified")).toBeTruthy();
    unmount();
    render(
      <ResourceActions
        clusterId="c1"
        target={POD}
        checkAccess={async () => {
          throw { kind: "k8s", code: 500, reason: "InternalError", hint: "x" };
        }}
        onAction={() => undefined}
      />,
    );
    await waitFor(() => expect(btn("delete")?.disabled).toBe(false));
    expect(screen.getByTestId("resource-actions-unverified")).toBeTruthy();
  });

  it("cluster-scoped targets render nothing and send no check", () => {
    const checkAccess = vi.fn();
    const { container } = render(
      <ResourceActions
        clusterId="c1"
        target={{ group: "", version: "v1", resource: "nodes", namespace: null, name: "n1" }}
        checkAccess={checkAccess}
        onAction={() => undefined}
      />,
    );
    expect(container.textContent).toBe("");
    expect(checkAccess).not.toHaveBeenCalled();
  });
});
