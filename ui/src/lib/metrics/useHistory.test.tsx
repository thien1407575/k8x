/**
 * CS-32 slice 32-3 acceptance tests — `useHistory` (design.md §2, ui-ux.md
 * §3/§5). Fake timers, promises flushed with `advanceTimersByTimeAsync`.
 * READ-ONLY for implementers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { HistoryRequest } from "../bindings";
import type { PromHistory } from "../api";
import { PROM_HISTORY_CPU, PROM_HISTORY_FORBIDDEN, PROM_HISTORY_MEM, PROM_TARGET_SPEC } from "./fixtures";
import { HISTORY_REFRESH_FLOOR_MS } from "./history";
import { HISTORY_ERROR_HINT, IDLE_HISTORY_VIEW, useHistory, type HistoryArgs, type LoadHistory } from "./useHistory";

const T0 = new Date("2026-11-21T10:00:00Z").getTime();

const REQ: HistoryRequest = {
  selector: { namespace: "checkout", pods: ["checkout-api-7d9f8b6c4-x2k9p"] },
  metric: "cpuUsage",
  window: "1h",
};
const ARGS: HistoryArgs = { clusterId: "kind-k8x-test", target: PROM_TARGET_SPEC, request: REQ };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

type Props = { args: HistoryArgs | null; token: number };
function mount(load: LoadHistory, initial: Props = { args: ARGS, token: 0 }) {
  return renderHook((p: Props) => useHistory(p.args, p.token, load), { initialProps: initial });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useHistory — loading", () => {
  it("args === null -> idle: no call", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    const { result } = mount(load, { args: null, token: 0 });
    await flush(60_000);
    expect(load).not.toHaveBeenCalled();
    expect(result.current).toEqual(IDLE_HISTORY_VIEW);
  });

  it("mount -> exactly one immediate load with (clusterId, target, request)", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    const { result } = mount(load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(ARGS.clusterId, ARGS.target, ARGS.request);
    expect(result.current.loading).toBe(true);
    expect(result.current.history).toBeNull();
    await flush();
    expect(result.current.loading).toBe(false);
    expect(result.current.history).toEqual(PROM_HISTORY_CPU);
    expect(result.current.receivedAt).toBe(T0);
    expect(result.current.startedAt).toBe(T0);
  });

  it("does NOT poll: no further load however long it stays mounted", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    mount(load);
    await flush(10 * 60_000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("an equal-content args object on re-render does not reload", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    const { rerender } = mount(load);
    await flush();
    rerender({ args: { ...ARGS, request: { ...REQ, selector: { ...REQ.selector, pods: [...REQ.selector.pods] } } }, token: 0 });
    await flush(30_000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("useHistory — scope change", () => {
  it("a window / metric / target / pod / cluster change loads immediately (no floor) and resets the view", async () => {
    const load = vi.fn<LoadHistory>(async (_c, _t, r) => structuredClone(r.metric === "memoryWorkingSet" ? PROM_HISTORY_MEM : PROM_HISTORY_CPU));
    const { result, rerender } = mount(load);
    await flush();
    expect(result.current.history).toEqual(PROM_HISTORY_CPU);
    const changes: HistoryArgs[] = [
      { ...ARGS, request: { ...REQ, window: "6h" } },
      { ...ARGS, request: { ...REQ, window: "6h", metric: "memoryWorkingSet" } },
      { ...ARGS, target: "obs/thanos:web", request: { ...REQ, window: "6h", metric: "memoryWorkingSet" } },
      { clusterId: "other", target: "obs/thanos:web", request: { ...REQ, window: "6h", metric: "memoryWorkingSet" } },
      {
        clusterId: "other",
        target: "obs/thanos:web",
        request: { selector: { namespace: "checkout", pods: ["p2"] }, metric: "memoryWorkingSet", window: "6h" },
      },
    ];
    let n = 1;
    for (const args of changes) {
      rerender({ args, token: 0 });
      n += 1;
      expect(load).toHaveBeenCalledTimes(n);
      expect(load).toHaveBeenLastCalledWith(args.clusterId, args.target, args.request);
      expect(result.current.history, "previous scope's data is dropped").toBeNull();
      await flush();
    }
  });

  it("drops the superseded scope's late result", async () => {
    const d1 = deferred<PromHistory>();
    const d2 = deferred<PromHistory>();
    const load = vi.fn<LoadHistory>().mockImplementationOnce(() => d1.promise).mockImplementationOnce(() => d2.promise);
    const { result, rerender } = mount(load);
    rerender({ args: { ...ARGS, request: { ...REQ, metric: "memoryWorkingSet" } }, token: 0 });
    await act(async () => d2.resolve(structuredClone(PROM_HISTORY_MEM)));
    expect(result.current.history).toEqual(PROM_HISTORY_MEM);
    await act(async () => d1.resolve(structuredClone(PROM_HISTORY_CPU)));
    expect(result.current.history, "late result of the old scope is ignored").toEqual(PROM_HISTORY_MEM);
    expect(result.current.loading).toBe(false);
  });

  it("args -> null goes idle and ignores a result still in flight", async () => {
    const d = deferred<PromHistory>();
    const load = vi.fn<LoadHistory>(() => d.promise);
    const { result, rerender } = mount(load);
    rerender({ args: null, token: 0 });
    expect(result.current).toEqual(IDLE_HISTORY_VIEW);
    await act(async () => d.resolve(structuredClone(PROM_HISTORY_CPU)));
    expect(result.current).toEqual(IDLE_HISTORY_VIEW);
  });
});

describe("useHistory — manual refresh", () => {
  it("within the 15 s floor after an available result: dropped; after it: one reload", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    const { rerender } = mount(load);
    await flush();
    await flush(5_000);
    rerender({ args: ARGS, token: 1 });
    await flush();
    expect(load, "floor not elapsed").toHaveBeenCalledTimes(1);
    await flush(HISTORY_REFRESH_FLOOR_MS - 5_000 + 1);
    rerender({ args: ARGS, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("the floor is measured from the previous START", async () => {
    const d = deferred<PromHistory>();
    const load = vi.fn<LoadHistory>().mockImplementationOnce(() => d.promise).mockResolvedValue(structuredClone(PROM_HISTORY_CPU));
    const { rerender } = mount(load);
    await flush(14_000); // load still pending
    await act(async () => d.resolve(structuredClone(PROM_HISTORY_CPU)));
    await flush(1_500); // 15.5 s after START, 1.5 s after finish
    rerender({ args: ARGS, token: 1 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("while a load is in flight a token change is dropped — never queued", async () => {
    const first = deferred<PromHistory>();
    const load = vi.fn<LoadHistory>().mockImplementationOnce(() => first.promise).mockResolvedValue(structuredClone(PROM_HISTORY_CPU));
    const { rerender } = mount(load);
    await flush(20_000);
    rerender({ args: ARGS, token: 1 });
    rerender({ args: ARGS, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(structuredClone(PROM_HISTORY_CPU)));
    await flush(30_000);
    expect(load, "no queued follow-up").toHaveBeenCalledTimes(1);
  });

  it("the previous history stays visible while a manual reload runs", async () => {
    const second = deferred<PromHistory>();
    const load = vi.fn<LoadHistory>().mockResolvedValueOnce(structuredClone(PROM_HISTORY_CPU)).mockImplementationOnce(() => second.promise);
    const { result, rerender } = mount(load);
    await flush(20_000);
    rerender({ args: ARGS, token: 1 });
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(true);
    expect(result.current.history).toEqual(PROM_HISTORY_CPU);
    await act(async () => second.resolve(structuredClone(PROM_HISTORY_MEM)));
    expect(result.current.history).toEqual(PROM_HISTORY_MEM);
    expect(result.current.startedAt).toBe(T0 + 20_000);
  });

  it("after an unavailable result Retry is allowed after 1 s (key-repeat guard only)", async () => {
    const load = vi
      .fn<LoadHistory>()
      .mockResolvedValueOnce(structuredClone(PROM_HISTORY_FORBIDDEN))
      .mockResolvedValue(structuredClone(PROM_HISTORY_CPU));
    const { result, rerender } = mount(load);
    await flush(500);
    rerender({ args: ARGS, token: 1 });
    await flush();
    expect(load, "within 1 s").toHaveBeenCalledTimes(1);
    await flush(1_000);
    rerender({ args: ARGS, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.history).toEqual(PROM_HISTORY_CPU);
  });

  it("works while the document is hidden", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    const { rerender } = mount(load);
    await flush(20_000);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      rerender({ args: ARGS, token: 1 });
      await flush();
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });
});

describe("useHistory — results and teardown", () => {
  it("a rejection becomes unavailable/error with the static hint — never the error text", async () => {
    const marker = "MARKER-ipc-error-text";
    const load = vi.fn<LoadHistory>(async () => Promise.reject({ kind: "notFound", message: marker }));
    const { result } = mount(load);
    await flush();
    const h = result.current.history;
    expect(h).not.toBeNull();
    expect(h!.state).toEqual({ state: "unavailable", reason: "error", hint: HISTORY_ERROR_HINT });
    expect(h!.series).toEqual([]);
    expect(h!.metric).toBe(REQ.metric);
    expect(h!.window).toBe(REQ.window);
    expect(JSON.stringify(result.current)).not.toContain(marker);
    expect(result.current.loading).toBe(false);
    expect(result.current.receivedAt).toBe(T0);
  });

  it("unmount drops a late result (no state update, no warning)", async () => {
    const d = deferred<PromHistory>();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.fn<LoadHistory>(() => d.promise);
    const { unmount } = mount(load);
    unmount();
    await act(async () => d.resolve(structuredClone(PROM_HISTORY_CPU)));
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("after unmount a token change cannot start a load", async () => {
    const load = vi.fn<LoadHistory>(async () => structuredClone(PROM_HISTORY_CPU));
    const { rerender, unmount } = mount(load);
    await flush(20_000);
    unmount();
    // (rerender after unmount is a no-op in RTL; the call count must stay 1)
    try {
      rerender({ args: ARGS, token: 1 });
    } catch {
      /* ignored */
    }
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
