/**
 * CS-33 slice 33-3a acceptance - `useReleaseDetail` (`lib/helm/useReleaseDetail.ts`).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract (G2-33-2b NIT-9: the per-window helm read cap is 2, so the detail view
 * must NOT fire history + values + manifest in parallel):
 *   export type DetailTab = "values" | "manifest" | "history";
 *   export type Slot<T> =
 *     | { state: "idle" }                                  // tab never opened
 *     | { state: "loading" }
 *     | { state: "available"; data: T }
 *     | { state: "unavailable"; reason: HelmUnavailableReason; hint: string }  // incl. reason "busy"
 *     | { state: "error"; message: string };
 *   export const BUSY_RETRY_MS = 500;
 *   export function useReleaseDetail(opts: {
 *     clusterId: string;
 *     release: ReleaseRef;
 *     revision: number | null;                              // null = current
 *     tab: DetailTab;                                       // active tab; ONLY this tab is fetched
 *     api?: Pick<HelmApi, "history" | "values" | "manifest">;
 *   }): {
 *     values: Slot<string>;                                  // the compact masked json string
 *     manifest: Slot<MaskedManifest>;
 *     history: Slot<RevisionRow[]>;
 *     retry: (tab: DetailTab) => void;
 *   };
 *
 * Rules: lazy per tab; a tab is fetched once (switching back uses the cache);
 * at most ONE helm call in flight per hook; on `unavailable{busy}` retry once
 * automatically after BUSY_RETRY_MS, then surface `unavailable{busy}`; retry()
 * re-fetches that tab; a changed release/revision clears the cache.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { BUSY_RETRY_MS, useReleaseDetail, type DetailTab } from "./useReleaseDetail";
import { HISTORY_OK, MANIFEST_OK, VALUES_OK, deferred, unavailable } from "./fixtures";
import type { HelmHistoryResult, HelmManifestResult, HelmValuesResult } from "../api";

const REL = { namespace: "shop", name: "web" };

function makeApi() {
  return {
    history: vi.fn<(c: string, r: typeof REL) => Promise<HelmHistoryResult>>(async () => HISTORY_OK),
    values: vi.fn<(c: string, r: typeof REL, rev: number | null) => Promise<HelmValuesResult>>(async () => VALUES_OK),
    manifest: vi.fn<(c: string, r: typeof REL, rev: number | null) => Promise<HelmManifestResult>>(async () => MANIFEST_OK),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const mount = (api: ReturnType<typeof makeApi>, tab: DetailTab, revision: number | null = null) =>
  renderHook((p: { tab: DetailTab; revision: number | null }) => useReleaseDetail({ clusterId: "c1", release: REL, revision: p.revision, tab: p.tab, api }), {
    initialProps: { tab, revision },
  });

describe("useReleaseDetail - lazy and serialized (NIT-9)", () => {
  it("fetches ONLY the active tab; the other slots stay idle", async () => {
    const api = makeApi();
    const { result } = mount(api, "values");
    expect(result.current.values.state).toBe("loading");
    expect(result.current.manifest.state).toBe("idle");
    expect(result.current.history.state).toBe("idle");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.values).toEqual({ state: "available", data: VALUES_OK.state === "available" ? VALUES_OK.values : "" });
    expect(api.values).toHaveBeenCalledTimes(1);
    expect(api.values).toHaveBeenCalledWith("c1", REL, null);
    expect(api.manifest).not.toHaveBeenCalled();
    expect(api.history).not.toHaveBeenCalled();
  });

  it("never has two helm reads in flight: switching tabs mid-flight waits for the first", async () => {
    const api = makeApi();
    const first = deferred<HelmValuesResult>();
    api.values.mockImplementationOnce(() => first.promise);
    const { result, rerender } = mount(api, "values");
    rerender({ tab: "manifest", revision: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(api.manifest).not.toHaveBeenCalled();
    await act(async () => {
      first.resolve(VALUES_OK);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.manifest).toHaveBeenCalledTimes(1);
    expect(result.current.manifest.state).toBe("available");
  });

  it("a visited tab is cached: switching back does not refetch", async () => {
    const api = makeApi();
    const { rerender } = mount(api, "values");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    rerender({ tab: "history", revision: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    rerender({ tab: "values", revision: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.values).toHaveBeenCalledTimes(1);
    expect(api.history).toHaveBeenCalledTimes(1);
  });

  it("passes the revision to values and manifest", async () => {
    const api = makeApi();
    const { rerender } = mount(api, "manifest", 6);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.manifest).toHaveBeenCalledWith("c1", REL, 6);
    rerender({ tab: "values", revision: 6 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.values).toHaveBeenCalledWith("c1", REL, 6);
  });

  it("a different revision clears the cache and refetches", async () => {
    const api = makeApi();
    const { rerender } = mount(api, "values", null);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    rerender({ tab: "values", revision: 5 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.values).toHaveBeenCalledTimes(2);
  });
});

describe("useReleaseDetail - busy (NIT-9) and failures", () => {
  it("retries once automatically after BUSY_RETRY_MS when the read gate is busy", async () => {
    const api = makeApi();
    api.values.mockResolvedValueOnce(unavailable<HelmValuesResult>("busy"));
    const { result } = mount(api, "values");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.values).toHaveBeenCalledTimes(1);
    expect(result.current.values.state).toBe("loading");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
    });
    expect(api.values).toHaveBeenCalledTimes(2);
    expect(result.current.values.state).toBe("available");
  });

  it("still busy after the single retry -> unavailable{busy} (no retry loop)", async () => {
    const api = makeApi();
    api.history.mockResolvedValue(unavailable<HelmHistoryResult>("busy"));
    const { result } = mount(api, "history");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS * 5);
    });
    expect(api.history).toHaveBeenCalledTimes(2);
    expect(result.current.history).toMatchObject({ state: "unavailable", reason: "busy" });
  });

  it("retry(tab) re-fetches that tab", async () => {
    const api = makeApi();
    api.manifest.mockResolvedValueOnce(unavailable<HelmManifestResult>("timeout"));
    const { result } = mount(api, "manifest");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.manifest).toMatchObject({ state: "unavailable", reason: "timeout" });
    act(() => result.current.retry("manifest"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.manifest).toHaveBeenCalledTimes(2);
    expect(result.current.manifest.state).toBe("available");
  });

  it("a non-busy unavailable result is not retried automatically", async () => {
    const api = makeApi();
    api.values.mockResolvedValue(unavailable<HelmValuesResult>("releaseNotFound"));
    const { result } = mount(api, "values");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS * 3);
    });
    expect(api.values).toHaveBeenCalledTimes(1);
    expect(result.current.values).toMatchObject({ state: "unavailable", reason: "releaseNotFound" });
  });

  it("a rejected call becomes the error state", async () => {
    const api = makeApi();
    api.history.mockRejectedValueOnce(new Error("ipc down"));
    const { result } = mount(api, "history");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.history.state).toBe("error");
  });

  it("drops results after unmount without throwing", async () => {
    const api = makeApi();
    const d = deferred<HelmValuesResult>();
    api.values.mockImplementationOnce(() => d.promise);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = mount(api, "values");
    unmount();
    await act(async () => {
      d.resolve(VALUES_OK);
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
    });
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});
