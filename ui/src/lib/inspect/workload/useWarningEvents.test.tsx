/**
 * CS-47 47-1 — Warning events hook (design.md §6). Implementer-owned.
 * One `v1/events` call per scope, in-flight de-dup, fail-soft, refetch on tick, stale scope dropped.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ListTableArgs, ResourceTablePage } from "../../api";

const listResourceTable = vi.fn<(args: ListTableArgs) => Promise<ResourceTablePage>>();
vi.mock("../../api", () => ({ listResourceTable: (args: ListTableArgs) => listResourceTable(args) }));

import { useWarningEvents } from "./useWarningEvents";

function page(reason: string, namespace: string | null = "shop"): ResourceTablePage {
  return {
    clusterId: "c1",
    gvr: "v1/events",
    namespaced: true,
    namespace,
    columns: [
      { name: "Reason", type: "string", format: "", priority: 0, description: "" },
      { name: "Object", type: "string", format: "", priority: 0, description: "" },
    ],
    rows: [{ uid: null, name: "e1", namespace, resourceVersion: null, createdAt: null, cells: [reason, "pod/p"] }],
    continueToken: null,
    resourceVersion: null,
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => listResourceTable.mockReset());

describe("useWarningEvents", () => {
  it("issues one Warning-events list for the scope and exposes columns + rows", async () => {
    listResourceTable.mockResolvedValue(page("BackOff"));
    const { result } = renderHook(() => useWarningEvents({ clusterId: "c1", namespace: "shop" }));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.columns).toEqual(["Reason", "Object"]);
    expect(result.current.rows[0].cells).toEqual(["BackOff", "pod/p"]);
    expect(listResourceTable).toHaveBeenCalledTimes(1);
    expect(listResourceTable).toHaveBeenCalledWith({
      clusterId: "c1",
      group: "",
      version: "v1",
      resource: "events",
      namespace: "shop",
      allNamespaces: false,
      labelSelector: null,
      fieldSelector: "type=Warning",
      limit: 500,
      continueToken: null,
    });
  });

  it("namespace null reads all namespaces", async () => {
    listResourceTable.mockResolvedValue(page("BackOff", null));
    renderHook(() => useWarningEvents({ clusterId: "c1", namespace: null }));
    await waitFor(() => expect(listResourceTable).toHaveBeenCalled());
    expect(listResourceTable.mock.calls[0][0]).toMatchObject({ namespace: null, allNamespaces: true });
  });

  it("two consumers of one scope share a single in-flight call", async () => {
    const d = deferred<ResourceTablePage>();
    listResourceTable.mockReturnValue(d.promise);
    const a = renderHook(() => useWarningEvents({ clusterId: "c1", namespace: "shop" }));
    const b = renderHook(() => useWarningEvents({ clusterId: "c1", namespace: "shop" }));
    expect(listResourceTable).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(page("BackOff")));
    await waitFor(() => expect(a.result.current.status).toBe("ready"));
    await waitFor(() => expect(b.result.current.status).toBe("ready"));
  });

  it("a failure sets status error with no rows and never throws", async () => {
    listResourceTable.mockRejectedValue({ kind: "k8s", code: 403, reason: "Forbidden" });
    const { result } = renderHook(() => useWarningEvents({ clusterId: "c1", namespace: "shop" }));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.rows).toEqual([]);
    expect(result.current.columns).toEqual([]);
  });

  it("refetches when the tick changes", async () => {
    listResourceTable.mockResolvedValueOnce(page("BackOff")).mockResolvedValueOnce(page("Failed"));
    const { result, rerender } = renderHook(({ tick }) => useWarningEvents({ clusterId: "c1", namespace: "shop", tick }), {
      initialProps: { tick: 0 },
    });
    await waitFor(() => expect(result.current.rows[0]?.cells[0]).toBe("BackOff"));
    rerender({ tick: 1 });
    await waitFor(() => expect(result.current.rows[0]?.cells[0]).toBe("Failed"));
    expect(listResourceTable).toHaveBeenCalledTimes(2);
  });

  it("drops a stale scope: the older namespace answering late never shows", async () => {
    const first = deferred<ResourceTablePage>();
    const second = deferred<ResourceTablePage>();
    listResourceTable.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ ns }) => useWarningEvents({ clusterId: "c1", namespace: ns }), {
      initialProps: { ns: "shop" },
    });
    rerender({ ns: "pay" });
    await act(async () => second.resolve(page("Pay", "pay")));
    await waitFor(() => expect(result.current.rows[0]?.cells[0]).toBe("Pay"));
    await act(async () => first.resolve(page("Shop")));
    expect(result.current.rows[0]?.cells[0]).toBe("Pay");
  });

  it("enabled=false makes no call and stays idle", () => {
    const { result } = renderHook(() => useWarningEvents({ clusterId: "c1", namespace: "shop", enabled: false }));
    expect(result.current.status).toBe("idle");
    expect(listResourceTable).not.toHaveBeenCalled();
  });
});
