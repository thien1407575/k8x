/**
 * CS-40 acceptance tests (slice 40-2) — D2: CPU / MEM columns are ALWAYS shown in
 * a scope that has a usage list (dash cells + header tooltip when metrics are
 * missing), instead of the CS-17 ruling Q7 "hidden columns + one notice"
 * (openspec/changes/cs-40-pod-columns-actions/design.md §3.4). RED until 40-2.
 * The notice itself is unchanged. The old Q7 assertions in
 * `PodsUsageTable.test.tsx` / `App.usage.test.tsx` are replaced at G1
 * (Integrity-ack I-3), never edited by the implementer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import PodsUsageTable from "./PodsUsageTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow, PodUsageList, PodUsageListArgs } from "../lib/api";
import { MOCK_METRICS_HINT, MOCK_POD_USAGE } from "../lib/metrics/fixtures";
import type { LoadUsageList } from "../lib/metrics/usePodUsageList";

const T0 = new Date("2026-11-13T10:00:00Z").getTime();
const PODS: PodRow[] = MOCK_PODS.slice(0, 3);
const Q8F2J = MOCK_PODS[1];
const ARGS: PodUsageListArgs = { clusterId: "kind-k8x-test", namespace: "checkout", allNamespaces: false, labelSelector: null };

const AVAILABLE: PodUsageList = {
  source: "metricsServer",
  state: { state: "available" },
  items: Object.values(MOCK_POD_USAGE).map((u) =>
    structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
  ),
  truncated: false,
};

const UNAVAILABLE: PodUsageList = {
  source: "metricsServer",
  state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
  items: [],
  truncated: false,
};

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function view(load: LoadUsageList, usageArgs: PodUsageListArgs | null = ARGS) {
  return render(<PodsUsageTable pods={PODS} usageArgs={usageArgs} usageRefreshToken={0} loadUsageList={load} />);
}

const header = (name: string) => screen.queryByRole("columnheader", { name });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PodsUsageTable — CPU / MEM are always present (D2)", () => {
  it("never available → CPU / MEM columns with dash cells + header tooltip; the notice stays", async () => {
    view(vi.fn<LoadUsageList>(async () => structuredClone(UNAVAILABLE)));
    await flush();
    expect(header("CPU")?.getAttribute("title")).toBe("Requires metrics-server");
    expect(header("MEM")?.getAttribute("title")).toBe("Requires metrics-server");
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("—");
    expect(screen.getByTestId(`pod-mem-${Q8F2J.name}`).textContent).toBe("—");
    expect(screen.getByTestId("pods-usage-notice").textContent).toContain(
      `metrics-server not available — ${MOCK_METRICS_HINT}`,
    );
  });

  it("before the first result the columns are already there (dashes, no layout jump later)", () => {
    view(vi.fn<LoadUsageList>(() => new Promise<PodUsageList>(() => undefined)));
    expect(header("CPU")).not.toBeNull();
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("—");
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
  });

  it("a rejected list call also keeps the columns (dashes)", async () => {
    view(vi.fn<LoadUsageList>(async () => Promise.reject({ kind: "notFound", message: "boom" })));
    await flush();
    expect(header("CPU")).not.toBeNull();
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("—");
  });

  it("available → the same columns now carry values and the source tooltip; no notice", async () => {
    view(vi.fn<LoadUsageList>(async () => structuredClone(AVAILABLE)));
    await flush();
    expect(header("CPU")?.getAttribute("title")).toBe("Current CPU usage · source: metrics-server");
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("140m");
    expect(screen.getByTestId(`pod-mem-${Q8F2J.name}`).textContent).toBe("176Mi");
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
  });

  it("metrics-server appears later → dashes become values, notice goes away", async () => {
    const load = vi
      .fn<LoadUsageList>()
      .mockResolvedValueOnce(structuredClone(UNAVAILABLE))
      .mockResolvedValue(structuredClone(AVAILABLE));
    view(load);
    await flush();
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("—");
    await flush(16_000);
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("140m");
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
  });

  it("no usage scope (idle / subset view: usageArgs null) → no CPU / MEM columns at all", async () => {
    const load = vi.fn<LoadUsageList>(async () => structuredClone(AVAILABLE));
    view(load, null);
    await flush();
    expect(header("CPU")).toBeNull();
    expect(header("MEM")).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});
