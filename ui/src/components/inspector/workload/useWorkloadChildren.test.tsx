/**
 * CS-47 47-2 (implementer-owned) — useWorkloadChildren (design.md §5): one call per (identity, tick),
 * calls only once enabled, per-section error, no cluster/context param (#34).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const listResourceTable = vi.fn();
vi.mock("../../../lib/api", () => ({ listResourceTable: (...a: unknown[]) => listResourceTable(...a) }));

import { useWorkloadChildren } from "./useWorkloadChildren";

const DOC = { spec: { selector: { matchLabels: { app: "web" } } } };
const page = (names: string[]) => ({
  columns: [{ name: "Name", type: "string" }],
  rows: names.map((n) => ({ name: n, namespace: "shop", createdAt: null, cells: [n] })),
});

const base = { clusterId: "c1", namespace: "shop", kind: "Deployment" as const, name: "web", doc: DOC as Record<string, unknown> | null, tick: 0, enabled: true };

beforeEach(() => {
  listResourceTable.mockReset();
});

describe("useWorkloadChildren", () => {
  it("makes no call while disabled", async () => {
    renderHook(() => useWorkloadChildren({ ...base, enabled: false }));
    await new Promise((r) => setTimeout(r, 10));
    expect(listResourceTable).not.toHaveBeenCalled();
  });

  it("Deployment: one pods call and one replicasets call, selector in the call", async () => {
    listResourceTable.mockImplementation(async () => page(["x"]));
    const { result } = renderHook(() => useWorkloadChildren(base));
    await waitFor(() => expect(result.current.pods.status).toBe("ready"));
    const res = listResourceTable.mock.calls.map((c) => (c[0] as { resource: string }).resource).sort();
    expect(res).toEqual(["pods", "replicasets"]);
    expect(listResourceTable.mock.calls[0][0]).toMatchObject({ labelSelector: "app=web", namespace: "shop", limit: 200 });
  });

  it("refetches on a new tick only, not on a new doc object", async () => {
    listResourceTable.mockImplementation(async () => page([]));
    const { result, rerender } = renderHook((p: typeof base) => useWorkloadChildren(p), { initialProps: base });
    await waitFor(() => expect(result.current.pods.status).toBe("ready"));
    rerender({ ...base, doc: { ...DOC } });
    await new Promise((r) => setTimeout(r, 10));
    expect(listResourceTable).toHaveBeenCalledTimes(2);
    rerender({ ...base, tick: 1 });
    await waitFor(() => expect(listResourceTable).toHaveBeenCalledTimes(4));
  });

  it("a failing call is a section-local error", async () => {
    listResourceTable.mockImplementation(async (a: { resource: string }) => {
      if (a.resource === "pods") throw { kind: "forbidden", message: "x" };
      return page([]);
    });
    const { result } = renderHook(() => useWorkloadChildren(base));
    await waitFor(() => expect(result.current.pods.status).toBe("error"));
    await waitFor(() => expect(result.current.replicaSets.status).toBe("ready"));
  });

  it("no selector: no pods call", async () => {
    renderHook(() => useWorkloadChildren({ ...base, kind: "DaemonSet", doc: { spec: {} } }));
    await new Promise((r) => setTimeout(r, 10));
    expect(listResourceTable).not.toHaveBeenCalled();
  });
});
