/**
 * CS-28-3 acceptance — ResourceActions with `scope="cluster"`
 * (design.md §4.2). Planner-owned — READ-ONLY for implementers. Without the
 * prop the component behaves exactly as in CS-12 (`ResourceActions.test.tsx`).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ResourceActions from "./ResourceActions";
import type { MutationAccess, ResourceRef } from "../../lib/mutation/mutation";

const NODE: ResourceRef = { group: "", version: "v1", resource: "nodes", namespace: null, name: "worker-1" };
const NS: ResourceRef = { group: "", version: "v1", resource: "namespaces", namespace: null, name: "scratch" };
const PROTECTED: ResourceRef = {
  group: "",
  version: "v1",
  resource: "namespaces",
  namespace: null,
  name: "kube-system",
};
const btn = (kind: string) => screen.queryByTestId(`resource-action-${kind}`) as HTMLButtonElement | null;
const access = (del: MutationAccess["delete"]): MutationAccess => ({
  delete: del,
  scale: "notApplicable",
  restart: "notApplicable",
});

describe("ResourceActions scope=cluster", () => {
  it("offers Delete… only, checks access once, reports the click", async () => {
    const checkAccess = vi.fn(async () => access("allowed"));
    const onAction = vi.fn();
    render(<ResourceActions clusterId="c1" target={NS} scope="cluster" checkAccess={checkAccess} onAction={onAction} />);
    expect(btn("delete")?.textContent).toBe("Delete…");
    expect(btn("scale")).toBeNull();
    expect(btn("restart")).toBeNull();
    await waitFor(() => expect(btn("delete")?.disabled).toBe(false));
    fireEvent.click(btn("delete") as HTMLButtonElement);
    expect(onAction).toHaveBeenCalledWith("delete");
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(checkAccess).toHaveBeenCalledWith("c1", NS);
  });

  it("a denied delete is disabled with a reason that has no namespace", async () => {
    render(
      <ResourceActions
        clusterId="c1"
        target={NODE}
        scope="cluster"
        checkAccess={async () => access("denied")}
        onAction={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("resource-action-delete-reason")).toBeTruthy());
    expect(btn("delete")?.disabled).toBe(true);
    expect(screen.getByTestId("resource-action-delete-reason").textContent).toBe(
      "Not allowed: RBAC denies delete nodes",
    );
  });

  it("a protected object is disabled with a static reason and never checks access", () => {
    const checkAccess = vi.fn(async () => access("allowed"));
    const onAction = vi.fn();
    render(
      <ResourceActions clusterId="c1" target={PROTECTED} scope="cluster" checkAccess={checkAccess} onAction={onAction} />,
    );
    expect(btn("delete")?.disabled).toBe(true);
    expect(screen.getByTestId("resource-actions-protected").textContent).toBe(
      "Protected: k8x does not delete system namespaces or system RBAC objects.",
    );
    fireEvent.click(btn("delete") as HTMLButtonElement);
    expect(onAction).not.toHaveBeenCalled();
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it("without scope a cluster-scoped target still renders nothing (CS-12 behaviour)", () => {
    const checkAccess = vi.fn(async () => access("allowed"));
    const { container } = render(
      <ResourceActions clusterId="c1" target={NS} checkAccess={checkAccess} onAction={() => undefined} />,
    );
    expect(container.firstChild).toBeNull();
    expect(checkAccess).not.toHaveBeenCalled();
  });
});
