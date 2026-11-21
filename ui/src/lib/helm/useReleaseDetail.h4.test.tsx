/**
 * CS-H4 H4-18 acceptance (test-only; G2-33-3 NIT-5) — `useReleaseDetail`:
 * a release / revision change while a helm read is in flight must NOT start a
 * second, concurrent read. The per-window helm read cap is 2 and the hook
 * promises at most ONE call in flight. Pass-2 planner, READ-ONLY for
 * implementers. Expected to pass against the current hook (no production
 * change is part of H4-18); it must stay green.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useReleaseDetail, type DetailTab } from "./useReleaseDetail";
import { HISTORY_OK, MANIFEST_OK, VALUES_OK, deferred } from "./fixtures";
import type { HelmHistoryResult, HelmManifestResult, HelmValuesResult } from "../api";

const REL = { namespace: "shop", name: "web" };
const OTHER = { namespace: "shop", name: "api" };

function makeApi() {
  const live = { inFlight: 0, max: 0 };
  const track = async <T,>(run: () => Promise<T>): Promise<T> => {
    live.inFlight += 1;
    live.max = Math.max(live.max, live.inFlight);
    try {
      return await run();
    } finally {
      live.inFlight -= 1;
    }
  };
  const api = {
    history: vi.fn<(c: string, r: typeof REL) => Promise<HelmHistoryResult>>(() => track(async () => HISTORY_OK)),
    values: vi.fn<(c: string, r: typeof REL, rev: number | null) => Promise<HelmValuesResult>>(() => track(async () => VALUES_OK)),
    manifest: vi.fn<(c: string, r: typeof REL, rev: number | null) => Promise<HelmManifestResult>>(() => track(async () => MANIFEST_OK)),
  };
  return { api, live, track };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Props = { tab: DetailTab; revision: number | null; release: typeof REL };

const mount = (api: ReturnType<typeof makeApi>["api"], initial: Props) =>
  renderHook((p: Props) => useReleaseDetail({ clusterId: "c1", release: p.release, revision: p.revision, tab: p.tab, api }), {
    initialProps: initial,
  });

const settle = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("useReleaseDetail — H4-18: a key change mid-flight never overlaps reads", () => {
  it("a revision change waits for the in-flight read, then reads the new revision", async () => {
    const { api, live, track } = makeApi();
    const first = deferred<HelmValuesResult>();
    const second = deferred<HelmValuesResult>();
    api.values.mockImplementationOnce(() => track(() => first.promise));
    api.values.mockImplementationOnce(() => track(() => second.promise));

    const { result, rerender } = mount(api, { tab: "values", revision: null, release: REL });
    await settle();
    expect(api.values).toHaveBeenCalledTimes(1);

    rerender({ tab: "values", revision: 3, release: REL });
    await settle(50);
    expect(api.values).toHaveBeenCalledTimes(1); // still ONE: the first has not settled
    expect(result.current.values.state).toBe("loading");

    await act(async () => {
      first.resolve(VALUES_OK);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.values).toHaveBeenCalledTimes(2);
    expect(api.values).toHaveBeenLastCalledWith("c1", REL, 3);
    // The stale first result is dropped, not shown for the new revision.
    expect(result.current.values.state).toBe("loading");

    await act(async () => {
      second.resolve(VALUES_OK);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.values.state).toBe("available");
    expect(live.max).toBe(1);
  });

  it("a different release behaves the same way (no concurrent read)", async () => {
    const { api, live, track } = makeApi();
    const first = deferred<HelmHistoryResult>();
    api.history.mockImplementationOnce(() => track(() => first.promise));

    const { result, rerender } = mount(api, { tab: "history", revision: null, release: REL });
    await settle();
    expect(api.history).toHaveBeenCalledTimes(1);

    rerender({ tab: "history", revision: null, release: OTHER });
    await settle(50);
    expect(api.history).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve(HISTORY_OK);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.history).toHaveBeenCalledTimes(2);
    expect(api.history).toHaveBeenLastCalledWith("c1", OTHER);
    expect(result.current.history.state).toBe("available");
    expect(live.max).toBe(1);
  });

  it("repeated key changes mid-flight still never exceed one read in flight", async () => {
    const { api, live, track } = makeApi();
    const first = deferred<HelmValuesResult>();
    api.values.mockImplementationOnce(() => track(() => first.promise));

    const { rerender } = mount(api, { tab: "values", revision: null, release: REL });
    await settle();
    for (const revision of [1, 2, 3, 4]) {
      rerender({ tab: "values", revision, release: REL });
      await settle(10);
    }
    expect(api.values).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve(VALUES_OK);
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle(0);
    expect(live.max).toBe(1);
    expect(api.values).toHaveBeenLastCalledWith("c1", REL, 4); // only the latest key is read afterwards
  });
});
