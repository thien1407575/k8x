/** CS-46 46-3 (implementer-owned) — owner references: link only when resolvable, text otherwise. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import InspectorRelated, { podOwnerApiVersion } from "./InspectorRelated";

const OWNERS = [{ apiVersion: "apps/v1", kind: "ReplicaSet", name: "web-5d8" }];

describe("InspectorRelated", () => {
  it("renders an empty state without owners", () => {
    render(<InspectorRelated owners={[]} namespace="default" />);
    expect(screen.getByText("No related objects.")).toBeTruthy();
  });

  it("renders plain text when no resolver or showResource is given", () => {
    render(<InspectorRelated owners={OWNERS} namespace="default" />);
    expect(screen.getByTestId("inspector-related-owner-text").textContent).toBe("ReplicaSet/web-5d8");
    expect(screen.queryByTestId("inspector-related-owner-link")).toBeNull();
  });

  it("renders plain text when the kind does not resolve", () => {
    const resolveOwner = vi.fn(() => null);
    render(<InspectorRelated owners={OWNERS} namespace="default" resolveOwner={resolveOwner} onShowResource={vi.fn()} />);
    expect(resolveOwner).toHaveBeenCalledWith("apps/v1", "ReplicaSet");
    expect(screen.getByTestId("inspector-related-owner-text")).toBeTruthy();
    expect(screen.queryByTestId("inspector-related-owner-link")).toBeNull();
  });

  it("renders a link that opens the owner in the child's namespace when resolvable", () => {
    const onShowResource = vi.fn();
    render(
      <InspectorRelated
        owners={OWNERS}
        namespace="default"
        resolveOwner={() => ({ gvr: "apps/v1/replicasets", namespaced: true })}
        onShowResource={onShowResource}
      />,
    );
    fireEvent.click(screen.getByTestId("inspector-related-owner-link"));
    expect(onShowResource).toHaveBeenCalledWith({ gvr: "apps/v1/replicasets", namespace: "default", select: "web-5d8" });
  });

  it("uses the all-namespaces scope for a cluster-scoped owner kind", () => {
    const onShowResource = vi.fn();
    render(
      <InspectorRelated
        owners={[{ apiVersion: "v1", kind: "Node", name: "n1" }]}
        namespace="default"
        resolveOwner={() => ({ gvr: "v1/nodes", namespaced: false })}
        onShowResource={onShowResource}
      />,
    );
    fireEvent.click(screen.getByTestId("inspector-related-owner-link"));
    expect(onShowResource).toHaveBeenCalledWith({ gvr: "v1/nodes", namespace: "*", select: "n1" });
  });

  it("passes cluster text through displayText (no raw escape sequences)", () => {
    render(<InspectorRelated owners={[{ apiVersion: "v1", kind: "Kind\u001b[31m", name: "n\u001b[0m" }]} namespace={null} />);
    expect(screen.getByTestId("inspector-related-owner-text").textContent).not.toContain("\u001b");
  });

  it("renders the optional children slot after the owners", () => {
    render(
      <InspectorRelated owners={OWNERS} namespace="default">
        <p data-testid="extra">extra</p>
      </InspectorRelated>,
    );
    expect(screen.getByTestId("extra")).toBeTruthy();
  });
});

describe("podOwnerApiVersion", () => {
  it("maps Pod owner kinds and leaves unknown kinds unresolvable", () => {
    expect(podOwnerApiVersion("ReplicaSet")).toBe("apps/v1");
    expect(podOwnerApiVersion("Job")).toBe("batch/v1");
    expect(podOwnerApiVersion("ReplicationController")).toBe("v1");
    expect(podOwnerApiVersion("Mystery")).toBe("");
  });
});
