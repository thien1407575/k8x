/**
 * CS-17 Step B acceptance tests — `usePodUsageList`, the pods-table usage
 * poller (openspec/changes/cs-17-pod-metrics/design.md §"Bước B";
 * DECISIONS #30; RefreshGate floors from Step A).
 *
 * Fake timers (setTimeout/setInterval/Date) — no RTL `waitFor`; promises are
 * flushed with `advanceTimersByTimeAsync`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { PodUsageList, PodUsageListArgs, PodUsageSummary } from "../api";
import { MOCK_METRICS_HINT } from "./fixtures";
import { IDLE_USAGE_VIEW, USAGE_LIST_ERROR_HINT, usePodUsageList, type LoadUsageList } from "./usePodUsageList";

const MI = 1024 * 1024;
const T0 = new Date("2026-11-13T10:00:00Z").getTime();

const ARGS: PodUsageListArgs = { clusterId: "kind-k8x-test", namespace: "checkout", allNamespaces: false, labelSelector: null };
const ARGS_ALL: PodUsageListArgs = { clusterId: "kind-k8x-test", namespace: null, allNamespaces: true, labelSelector: null };

const summary = (name: string): PodUsageSummary => ({
  namespace: "checkout",
  name,
  usage: { cpuMillis: 140, memoryBytes: 176 * MI },
  sample: { state: "available", timestamp: "2026-11-13T09:59:48Z", windowSecs: 30, ageSecs: 12 },
});

const available = (names: string[] = ["web-1"], truncated = false): PodUsageList => ({
  source: "metricsServer",
  state: { state: "available" },
  items: names.map(summary),
  truncated,
});

const UNAVAILABLE: PodUsageList = {
  source: "metricsServer",
  state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
  items: [],
  truncated: false,
};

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

let visibility: DocumentVisibilityState = "visible";
function setVisibility(v: DocumentVisibilityState) {
  visibility = v;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

type Props = { args: PodUsageListArgs | null; token: number };

function mount(load: LoadUsageList, initial: Props = { args: ARGS, token: 0 }) {
  return renderHook((p: Props) => usePodUsageList(p.args, p.token, load), { initialProps: initial });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => visibility === "hidden" });
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(document, "hidden");
});

describe("usePodUsageList — loading", () => {
  it("args === null → idle: no call", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { result } = mount(load, { args: null, token: 0 });
    await flush(60_000);
    expect(load).not.toHaveBeenCalled();
    expect(result.current).toEqual(IDLE_USAGE_VIEW);
  });

  it("mount → exactly one immediate load with the scope args", async () => {
    const load = vi.fn<LoadUsageList>(async () => available(["web-1", "web-2"]));
    const { result } = mount(load);
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(ARGS);
    expect(result.current.state).toEqual({ state: "available" });
    expect(result.current.index.get("checkout/web-1")?.usage.cpuMillis).toBe(140);
    expect(result.current.index.size).toBe(2);
    expect(result.current.itemCount).toBe(2);
    expect(result.current.truncated).toBe(false);
    expect(result.current.everAvailable).toBe(true);
    expect(result.current.receivedAt).toBe(T0);
  });

  it("surfaces the truncated flag", async () => {
    const load = vi.fn<LoadUsageList>(async () => available(["a", "b", "c"], true));
    const { result } = mount(load);
    await flush();
    expect(result.current.truncated).toBe(true);
    expect(result.current.itemCount).toBe(3);
  });

  it("an equal-content args object on re-render does not reload", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { rerender } = mount(load);
    await flush();
    rerender({ args: { ...ARGS }, token: 0 });
    await flush(2_000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("usePodUsageList — automatic refresh (15 s floor)", () => {
  it("no second load before 15 s; one more once the floor has passed", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    mount(load);
    await flush();
    await flush(14_000);
    expect(load).toHaveBeenCalledTimes(1);
    await flush(2_000);
    expect(load).toHaveBeenCalledTimes(2);
    await flush(15_000);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("never a second concurrent load while one is in flight", async () => {
    const first = deferred<PodUsageList>();
    const load = vi.fn<LoadUsageList>().mockImplementationOnce(() => first.promise).mockResolvedValue(available());
    mount(load);
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(available()));
    await flush(16_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("no automatic load while the document is hidden; resumes when visible", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    mount(load);
    await flush();
    setVisibility("hidden");
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    await flush(1_500);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps polling while the list is unavailable (Q11)", async () => {
    const load = vi.fn<LoadUsageList>(async () => structuredClone(UNAVAILABLE));
    const { result } = mount(load);
    await flush();
    expect(result.current.state).toEqual(UNAVAILABLE.state);
    expect(result.current.everAvailable).toBe(false);
    await flush(16_000);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("usePodUsageList — manual refresh (r / Refresh)", () => {
  it("a token change loads again, but not within 1 s of the previous start", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { rerender } = mount(load);
    await flush(500);
    rerender({ args: ARGS, token: 1 });
    await flush();
    expect(load, "manual floor 1 s").toHaveBeenCalledTimes(1);
    await flush(1_000);
    rerender({ args: ARGS, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a token change while a load is in flight is dropped — never queued", async () => {
    const first = deferred<PodUsageList>();
    const load = vi.fn<LoadUsageList>().mockImplementationOnce(() => first.promise).mockResolvedValue(available());
    const { rerender } = mount(load);
    await flush(2_000);
    rerender({ args: ARGS, token: 1 });
    rerender({ args: ARGS, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(available()));
    await flush(2_000);
    expect(load, "no queued follow-up").toHaveBeenCalledTimes(1);
  });

  it("manual refresh works while the document is hidden", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { rerender } = mount(load);
    await flush(2_000);
    setVisibility("hidden");
    rerender({ args: ARGS, token: 1 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("usePodUsageList — results", () => {
  it("everAvailable latches for the scope; a later unavailable result keeps it", async () => {
    const load = vi
      .fn<LoadUsageList>()
      .mockResolvedValueOnce(available())
      .mockResolvedValue(structuredClone(UNAVAILABLE));
    const { result } = mount(load);
    await flush();
    expect(result.current.everAvailable).toBe(true);
    await flush(16_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.state).toEqual(UNAVAILABLE.state);
    expect(result.current.everAvailable).toBe(true);
    expect(result.current.index.size).toBe(0);
  });

  it("a rejection becomes unavailable/error with the static hint — never the error text", async () => {
    const marker = "MARKER-ipc-error-text";
    const load = vi.fn<LoadUsageList>(async () => Promise.reject({ kind: "notFound", message: marker }));
    const { result } = mount(load);
    await flush();
    expect(result.current.state).toEqual({ state: "unavailable", reason: "error", hint: USAGE_LIST_ERROR_HINT });
    expect(result.current.index.size).toBe(0);
    expect(result.current.itemCount).toBe(0);
    expect(result.current.receivedAt).toBe(T0);
    expect(JSON.stringify(result.current.state)).not.toContain(marker);
  });

  it("receivedAt is the time the result arrived", async () => {
    const d = deferred<PodUsageList>();
    const load = vi.fn<LoadUsageList>(() => d.promise);
    const { result } = mount(load);
    await flush(3_000);
    await act(async () => d.resolve(available()));
    expect(result.current.receivedAt).toBe(T0 + 3_000);
  });
});

describe("usePodUsageList — scope changes and teardown", () => {
  it("a new scope resets the view, loads immediately, and drops the old scope's late result", async () => {
    const d1 = deferred<PodUsageList>();
    const d2 = deferred<PodUsageList>();
    const load = vi
      .fn<LoadUsageList>()
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2.promise)
      .mockResolvedValue(available());
    const { result, rerender } = mount(load);
    await flush();
    rerender({ args: ARGS_ALL, token: 0 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith(ARGS_ALL);
    await act(async () => d1.resolve(available()));
    expect(result.current.state, "late result of the old scope is dropped").toBeNull();
    await act(async () => d2.resolve(structuredClone(UNAVAILABLE)));
    expect(result.current.state).toEqual(UNAVAILABLE.state);
    expect(result.current.everAvailable).toBe(false);
  });

  it("everAvailable resets on a scope change", async () => {
    const load = vi
      .fn<LoadUsageList>()
      .mockResolvedValueOnce(available())
      .mockResolvedValue(structuredClone(UNAVAILABLE));
    const { result, rerender } = mount(load);
    await flush();
    expect(result.current.everAvailable).toBe(true);
    rerender({ args: ARGS_ALL, token: 0 });
    await flush();
    expect(result.current.everAvailable).toBe(false);
  });

  it("args → null stops polling and returns to idle", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { result, rerender } = mount(load);
    await flush();
    rerender({ args: null, token: 0 });
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual(IDLE_USAGE_VIEW);
  });

  it("unmount stops polling; a pending result after unmount is dropped", async () => {
    const d = deferred<PodUsageList>();
    const load = vi.fn<LoadUsageList>(() => d.promise);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { unmount } = mount(load);
    await flush();
    unmount();
    await act(async () => d.resolve(available()));
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
