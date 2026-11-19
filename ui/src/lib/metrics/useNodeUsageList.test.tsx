/**
 * CS-29a slice 29-3 acceptance tests (RED, planner-written, READ-ONLY for the
 * implementer) — `useNodeUsageList`, the Nodes-table usage poller. Mirrors
 * `usePodUsageList.test.tsx` (CS-17 Step B) with the scope = the cluster id;
 * same RefreshGate floors (15 s auto / 1 s manual), static error hint only.
 *
 * Fake timers — no RTL `waitFor`; promises flushed with `advanceTimersByTimeAsync`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { NodeUsageList } from "../api";
import { MOCK_METRICS_HINT, NODE_USAGE_NO_MEM, NODE_USAGE_OK } from "./fixtures";
import { IDLE_NODE_USAGE_VIEW, useNodeUsageList, type LoadNodeUsageList } from "./useNodeUsageList";
import { USAGE_LIST_ERROR_HINT } from "./usePodUsageList";

const T0 = new Date("2026-11-19T10:00:00Z").getTime();
const CLUSTER = "kind-k8x-test";
const OTHER = "prod-eu-west";

const available = (names: string[] = ["node-a"], truncated = false): NodeUsageList => ({
  source: "metricsServer",
  state: { state: "available" },
  items: names.map((name) => ({ ...structuredClone(NODE_USAGE_OK), name })),
  truncated,
});

const UNAVAILABLE: NodeUsageList = {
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

type Props = { clusterId: string | null; enabled: boolean; token: number };

function mount(load: LoadNodeUsageList, initial: Props = { clusterId: CLUSTER, enabled: true, token: 0 }) {
  return renderHook((p: Props) => useNodeUsageList(p.clusterId, p.enabled, p.token, load), { initialProps: initial });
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

describe("useNodeUsageList — idle", () => {
  it("clusterId === null → idle: no call", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
    const { result } = mount(load, { clusterId: null, enabled: true, token: 0 });
    await flush(60_000);
    expect(load).not.toHaveBeenCalled();
    expect(result.current).toEqual(IDLE_NODE_USAGE_VIEW);
  });

  it("enabled === false → idle: no call", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
    const { result } = mount(load, { clusterId: CLUSTER, enabled: false, token: 0 });
    await flush(60_000);
    expect(load).not.toHaveBeenCalled();
    expect(result.current).toEqual(IDLE_NODE_USAGE_VIEW);
  });
});

describe("useNodeUsageList — loading", () => {
  it("mount → exactly one immediate load with the cluster id; the view indexes by node name", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available(["node-a", "node-b"]));
    const { result } = mount(load);
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(CLUSTER);
    expect(result.current.state).toEqual({ state: "available" });
    expect(result.current.index.get("node-a")?.usage.cpuMillis).toBe(1500);
    expect(result.current.index.size).toBe(2);
    expect(result.current.itemCount).toBe(2);
    expect(result.current.truncated).toBe(false);
    expect(result.current.everAvailable).toBe(true);
    expect(result.current.receivedAt).toBe(T0);
  });

  it("surfaces the truncated flag", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available(["a", "b", "c"], true));
    const { result } = mount(load);
    await flush();
    expect(result.current.truncated).toBe(true);
    expect(result.current.itemCount).toBe(3);
  });

  it("a node with a missing memory sample keeps its null (never 0) in the view", async () => {
    const list = available();
    list.items = [structuredClone(NODE_USAGE_NO_MEM)];
    const { result } = mount(vi.fn<LoadNodeUsageList>(async () => list));
    await flush();
    expect(result.current.index.get("node-nomem")?.usage.memoryBytes).toBeNull();
  });

  it("a re-render with the same cluster does not reload", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
    const { rerender } = mount(load);
    await flush();
    rerender({ clusterId: CLUSTER, enabled: true, token: 0 });
    await flush(2_000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("useNodeUsageList — automatic refresh (15 s floor)", () => {
  it("no second load before 15 s; one more once the floor has passed", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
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
    const first = deferred<NodeUsageList>();
    const load = vi.fn<LoadNodeUsageList>().mockImplementationOnce(() => first.promise).mockResolvedValue(available());
    mount(load);
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(available()));
    await flush(5_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("no automatic load while the document is hidden; resumes when visible", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
    mount(load);
    await flush();
    setVisibility("hidden");
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    await flush(1_500);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps polling while the list is unavailable (metrics-server may be installed later)", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => structuredClone(UNAVAILABLE));
    const { result } = mount(load);
    await flush();
    expect(result.current.state).toEqual(UNAVAILABLE.state);
    expect(result.current.everAvailable).toBe(false);
    await flush(16_000);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("useNodeUsageList — manual refresh", () => {
  it("a token change loads again, but not within 1 s of the previous start", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
    const { rerender } = mount(load);
    await flush(500);
    rerender({ clusterId: CLUSTER, enabled: true, token: 1 });
    await flush();
    expect(load, "manual floor 1 s").toHaveBeenCalledTimes(1);
    await flush(1_000);
    rerender({ clusterId: CLUSTER, enabled: true, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a token change while a load is in flight is dropped — never queued", async () => {
    const first = deferred<NodeUsageList>();
    const load = vi.fn<LoadNodeUsageList>().mockImplementationOnce(() => first.promise).mockResolvedValue(available());
    const { rerender } = mount(load);
    await flush(2_000);
    rerender({ clusterId: CLUSTER, enabled: true, token: 1 });
    rerender({ clusterId: CLUSTER, enabled: true, token: 2 });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(available()));
    await flush(2_000);
    expect(load, "no queued follow-up").toHaveBeenCalledTimes(1);
  });
});

describe("useNodeUsageList — results", () => {
  it("everAvailable latches for the scope; a later unavailable result keeps it", async () => {
    const load = vi.fn<LoadNodeUsageList>().mockResolvedValueOnce(available()).mockResolvedValue(structuredClone(UNAVAILABLE));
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
    const load = vi.fn<LoadNodeUsageList>(async () => Promise.reject({ kind: "notFound", message: marker }));
    const { result } = mount(load);
    await flush();
    expect(result.current.state).toEqual({ state: "unavailable", reason: "error", hint: USAGE_LIST_ERROR_HINT });
    expect(result.current.index.size).toBe(0);
    expect(result.current.itemCount).toBe(0);
    expect(result.current.receivedAt).toBe(T0);
    expect(JSON.stringify(result.current.state)).not.toContain(marker);
  });

  it("receivedAt is the time the result arrived", async () => {
    const d = deferred<NodeUsageList>();
    const { result } = mount(vi.fn<LoadNodeUsageList>(() => d.promise));
    await flush(3_000);
    await act(async () => d.resolve(available()));
    expect(result.current.receivedAt).toBe(T0 + 3_000);
  });
});

describe("useNodeUsageList — scope changes and teardown", () => {
  it("a new cluster resets the view, loads immediately, and drops the old cluster's late result", async () => {
    const d1 = deferred<NodeUsageList>();
    const d2 = deferred<NodeUsageList>();
    const load = vi
      .fn<LoadNodeUsageList>()
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2.promise)
      .mockResolvedValue(available());
    const { result, rerender } = mount(load);
    await flush();
    rerender({ clusterId: OTHER, enabled: true, token: 0 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith(OTHER);
    await act(async () => d1.resolve(available()));
    expect(result.current.state, "late result of the old cluster is dropped").toBeNull();
    await act(async () => d2.resolve(structuredClone(UNAVAILABLE)));
    expect(result.current.state).toEqual(UNAVAILABLE.state);
    expect(result.current.everAvailable).toBe(false);
  });

  it("everAvailable resets on a cluster change", async () => {
    const load = vi.fn<LoadNodeUsageList>().mockResolvedValueOnce(available()).mockResolvedValue(structuredClone(UNAVAILABLE));
    const { result, rerender } = mount(load);
    await flush();
    expect(result.current.everAvailable).toBe(true);
    rerender({ clusterId: OTHER, enabled: true, token: 0 });
    await flush();
    expect(result.current.everAvailable).toBe(false);
  });

  it("enabled → false stops polling and returns to idle", async () => {
    const load = vi.fn<LoadNodeUsageList>(async () => available());
    const { result, rerender } = mount(load);
    await flush();
    rerender({ clusterId: CLUSTER, enabled: false, token: 0 });
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual(IDLE_NODE_USAGE_VIEW);
  });

  it("unmount stops polling; a pending result after unmount is dropped", async () => {
    const d = deferred<NodeUsageList>();
    const load = vi.fn<LoadNodeUsageList>(() => d.promise);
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
