/**
 * CS-33 slice 33-3b acceptance - `useTopology` (`lib/topology/useTopology.ts`). Planner-owned -
 * READ-ONLY for implementers.
 *
 * Contract:
 *   export type TopologyState =
 *     | { state: "loading" }
 *     | { state: "available"; topology: Topology; unavailable: TopoKind[] }
 *     | { state: "error"; message: string };               // IpcError / rejected promise
 *   export interface TopologyApi { get(clusterId: string, namespace: string, root: TopologyRoot): Promise<TopologyResult> }
 *   export const defaultTopologyApi: TopologyApi;           // wraps api.ts topologyGet
 *   export function useTopology(opts: {
 *     clusterId: string; namespace: string; root: TopologyRoot | null; // null = nothing to load yet
 *     api?: TopologyApi;
 *   }): { result: TopologyState | null; refresh: () => void };         // null while root is null
 *
 * Rules: one get per (clusterId, namespace, root.kind, root.name); a stale answer or one after
 * unmount is dropped; refresh() refetches (loading again); a result with `unavailable` kinds is
 * still `available` (partial graph is data).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { defaultTopologyApi, useTopology } from "./useTopology";
import { RESULT_ALONE, RESULT_FULL, RESULT_PARTIAL, deferred } from "./fixtures";
import type { TopologyResult, TopologyRoot } from "../api";

const ROOT: TopologyRoot = { kind: "Deployment", name: "web" };
const apiOf = (get: (c: string, ns: string, r: TopologyRoot) => Promise<TopologyResult>) => ({ get: vi.fn(get) });

describe("useTopology", () => {
  it("null root: nothing is loaded", () => {
    const api = apiOf(async () => RESULT_FULL);
    const { result } = renderHook(() => useTopology({ clusterId: "c1", namespace: "shop", root: null, api }));
    expect(result.current.result).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("loads once and exposes topology + unavailable kinds", async () => {
    const api = apiOf(async () => RESULT_PARTIAL);
    const { result } = renderHook(() => useTopology({ clusterId: "c1", namespace: "shop", root: ROOT, api }));
    expect(result.current.result?.state).toBe("loading");
    await waitFor(() => expect(result.current.result?.state).toBe("available"));
    expect(result.current.result).toMatchObject({ state: "available", unavailable: ["Ingress", "Job"] });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith("c1", "shop", ROOT);
  });

  it("an inline root object with the same values does not refetch on every render", async () => {
    const api = apiOf(async () => RESULT_FULL);
    const { rerender } = renderHook(() => useTopology({ clusterId: "c1", namespace: "shop", root: { kind: "Deployment", name: "web" }, api }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    rerender();
    rerender();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("rejected promise -> error state with a message", async () => {
    const api = apiOf(async () => Promise.reject({ kind: "forbidden", message: "no access" }));
    const { result } = renderHook(() => useTopology({ clusterId: "c1", namespace: "shop", root: ROOT, api }));
    await waitFor(() => expect(result.current.result?.state).toBe("error"));
    if (result.current.result?.state === "error") {
      expect(result.current.result.message).toBe("Request failed.");
      expect(result.current.result.message).not.toContain("no access");
    }
  });

  it("refresh refetches and shows loading again", async () => {
    const d = deferred<TopologyResult>();
    const api = apiOf(async () => RESULT_FULL);
    const { result } = renderHook(() => useTopology({ clusterId: "c1", namespace: "shop", root: ROOT, api }));
    await waitFor(() => expect(result.current.result?.state).toBe("available"));
    api.get.mockImplementationOnce(() => d.promise);
    act(() => result.current.refresh());
    expect(result.current.result?.state).toBe("loading");
    await act(async () => d.resolve(RESULT_ALONE));
    expect(result.current.result).toMatchObject({ state: "available" });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("a root change refetches; the stale answer of the old root is dropped", async () => {
    const first = deferred<TopologyResult>();
    const second = deferred<TopologyResult>();
    const api = apiOf((_c, _ns, r) => (r.name === "a" ? first.promise : second.promise));
    const { result, rerender } = renderHook(({ name }) => useTopology({ clusterId: "c1", namespace: "shop", root: { kind: "Deployment", name }, api }), {
      initialProps: { name: "a" },
    });
    rerender({ name: "b" });
    await act(async () => second.resolve(RESULT_ALONE));
    await act(async () => first.resolve(RESULT_FULL));
    expect(result.current.result).toMatchObject({ state: "available", topology: RESULT_ALONE.topology });
  });

  it("drops an answer that arrives after unmount without logging", async () => {
    const d = deferred<TopologyResult>();
    const api = apiOf(() => d.promise);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderHook(() => useTopology({ clusterId: "c1", namespace: "shop", root: ROOT, api }));
    unmount();
    await act(async () => d.resolve(RESULT_FULL));
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("defaultTopologyApi", () => {
  it("fixture mode returns the root alone, never throws", async () => {
    const r = await defaultTopologyApi.get("c1", "shop", ROOT);
    expect(r.topology.root).toBe("Deployment/web");
  });
});
