/**
 * CS-33 slice 33-3a acceptance - `useReleases` (`lib/helm/useReleases.ts`).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export type ReleasesState =
 *     | { state: "loading" }
 *     | { state: "available"; releases: ReleaseSummary[] }
 *     | { state: "unavailable"; reason: HelmUnavailableReason; hint: string }
 *     | { state: "error"; message: string };            // IPC boundary failure (promise rejected)
 *   export function useReleases(opts: {
 *     clusterId: string;
 *     namespace: string | null;                          // null = all namespaces
 *     api?: Pick<HelmApi, "list">;                       // default: defaultHelmApi
 *   }): { result: ReleasesState; refresh: () => void };
 *
 * Rules: one list call per (clusterId, namespace); a late answer for a previous
 * namespace / an unmounted hook is dropped (window closed / switched); an
 * `unavailable` result is DATA (never the error state); refresh() re-fetches
 * and shows loading again.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useReleases } from "./useReleases";
import { RELEASES_OK, deferred, hintOf, unavailable } from "./fixtures";
import type { HelmReleasesResult } from "../api";

const apiOf = (list: (c: string, ns: string | null) => Promise<HelmReleasesResult>) => ({ list: vi.fn(list) });

describe("useReleases", () => {
  it("starts loading, then exposes the releases", async () => {
    const api = apiOf(async () => RELEASES_OK);
    const { result } = renderHook(() => useReleases({ clusterId: "c1", namespace: "shop", api }));
    expect(result.current.result.state).toBe("loading");
    await waitFor(() => expect(result.current.result.state).toBe("available"));
    if (result.current.result.state === "available") expect(result.current.result.releases).toHaveLength(3);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith("c1", "shop");
  });

  it("namespace null means all namespaces", async () => {
    const api = apiOf(async () => RELEASES_OK);
    renderHook(() => useReleases({ clusterId: "c1", namespace: null, api }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("c1", null));
  });

  it("unavailable is data: reason + hint pass through, not the error state", async () => {
    const api = apiOf(async () => unavailable<HelmReleasesResult>("notInstalled"));
    const { result } = renderHook(() => useReleases({ clusterId: "c1", namespace: "shop", api }));
    await waitFor(() => expect(result.current.result.state).toBe("unavailable"));
    expect(result.current.result).toEqual({ state: "unavailable", reason: "notInstalled", hint: hintOf("notInstalled") });
  });

  it("a rejected promise becomes the error state with a message", async () => {
    const api = apiOf(async () => {
      throw new Error("ipc down");
    });
    const { result } = renderHook(() => useReleases({ clusterId: "c1", namespace: "shop", api }));
    await waitFor(() => expect(result.current.result.state).toBe("error"));
  });

  it("refresh() re-fetches and goes back to loading", async () => {
    const d = deferred<HelmReleasesResult>();
    const api = apiOf(async () => RELEASES_OK);
    const { result } = renderHook(() => useReleases({ clusterId: "c1", namespace: "shop", api }));
    await waitFor(() => expect(result.current.result.state).toBe("available"));
    api.list.mockImplementationOnce(() => d.promise);
    act(() => result.current.refresh());
    expect(result.current.result.state).toBe("loading");
    expect(api.list).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve(RELEASES_OK));
    expect(result.current.result.state).toBe("available");
  });

  it("changing the namespace re-fetches; the stale answer of the old namespace is dropped", async () => {
    const first = deferred<HelmReleasesResult>();
    const second = deferred<HelmReleasesResult>();
    const api = apiOf((_c, ns) => (ns === "a" ? first.promise : second.promise));
    const { result, rerender } = renderHook(({ ns }) => useReleases({ clusterId: "c1", namespace: ns, api }), {
      initialProps: { ns: "a" as string | null },
    });
    rerender({ ns: "b" });
    await act(async () => second.resolve({ state: "available", releases: [] }));
    expect(result.current.result).toEqual({ state: "available", releases: [] });
    await act(async () => first.resolve(RELEASES_OK));
    expect(result.current.result).toEqual({ state: "available", releases: [] });
  });

  it("drops a result that arrives after unmount (closed window), without throwing", async () => {
    const d = deferred<HelmReleasesResult>();
    const api = apiOf(() => d.promise);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderHook(() => useReleases({ clusterId: "c1", namespace: "shop", api }));
    unmount();
    await act(async () => d.resolve(RELEASES_OK));
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});
