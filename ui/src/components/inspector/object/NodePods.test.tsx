/**
 * CS-48 48-3 (implementer-owned) — NodePods: one read-only `listResourceTable` call per identity
 * (design §6), rows link to the pod, forbidden and empty states stay local.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// The spy only records calls; the answer comes from a plain function, so a rejection is handled
// by the component alone (a spy that wraps a rejecting promise reports it as unhandled).
const api = vi.hoisted(() => {
  const state: { answer: () => Promise<unknown> } = { answer: () => Promise.resolve(undefined) };
  return { state, calls: [] as unknown[] };
});
const listResourceTable = Object.assign(
  (...a: unknown[]) => {
    api.calls.push(a[0]);
    return api.state.answer();
  },
  {
    mockReset: () => {
      api.calls.length = 0;
    },
    mockResolvedValue: (v: unknown) => {
      api.state.answer = () => Promise.resolve(v);
    },
    mockImplementation: (f: () => Promise<unknown>) => {
      api.state.answer = f;
    },
  },
);
vi.mock("../../../lib/api", () => ({ listResourceTable: (...a: unknown[]) => listResourceTable(...a) }));

import NodePods from "./NodePods";

const page = (rows: { name: string; namespace: string | null; status: string }[]) => ({
  columns: [{ name: "Name" }, { name: "Ready" }, { name: "Status" }],
  rows: rows.map((r) => ({ name: r.name, namespace: r.namespace, createdAt: null, cells: [r.name, "1/1", r.status] })),
});

beforeEach(() => listResourceTable.mockReset());

describe("NodePods", () => {
  it("lists pods with spec.nodeName, limit 200, ONE call; row link calls onShowResource", async () => {
    listResourceTable.mockResolvedValue(page([{ name: "web-1", namespace: "checkout", status: "Running" }]));
    const onShow = vi.fn();
    const { rerender } = render(<NodePods clusterId="c1" node="node-a" onShowResource={onShow} />);
    await waitFor(() => expect(screen.getByTestId("node-pod-row")).toBeTruthy());
    rerender(<NodePods clusterId="c1" node="node-a" onShowResource={onShow} />);
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]).toEqual(
      expect.objectContaining({
        clusterId: "c1",
        resource: "pods",
        allNamespaces: true,
        fieldSelector: "spec.nodeName=node-a",
        limit: 200,
      }),
    );
    expect(screen.getByText("Running")).toBeTruthy();
    fireEvent.click(screen.getByTestId("node-pod-link"));
    expect(onShow).toHaveBeenCalledWith({ gvr: "v1/pods", namespace: "checkout", select: "web-1" });
  });

  it("empty list reads `No pods on this node.`", async () => {
    listResourceTable.mockResolvedValue(page([]));
    render(<NodePods clusterId="c1" node="node-a" />);
    await waitFor(() => expect(screen.getByTestId("node-pods-empty")).toBeTruthy());
  });

  it("forbidden is a local message, never a throw", async () => {
    listResourceTable.mockImplementation(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(Object.assign(new Error("no"), { kind: "forbidden" })), 0)),
    );
    render(<NodePods clusterId="c1" node="node-a" />);
    await waitFor(() => expect(screen.getByTestId("node-pods-error").textContent).toContain("Not allowed"));
  });

  it("a new node identity makes a new call", async () => {
    listResourceTable.mockResolvedValue(page([]));
    const { rerender } = render(<NodePods clusterId="c1" node="node-a" />);
    await waitFor(() => expect(screen.getByTestId("node-pods-empty")).toBeTruthy());
    rerender(<NodePods clusterId="c1" node="node-b" />);
    await waitFor(() => expect(api.calls).toHaveLength(2));
  });
});
