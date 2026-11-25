/**
 * CS-17 Step B acceptance tests — PodsUsageTable: pods table + usage
 * columns + ruling Q7 (columns hidden + one notice while the cluster has
 * never served metrics for this scope) — openspec/changes/cs-17-pod-metrics/
 * design.md §"Bước B".
 *
 * Fake timers (setTimeout/setInterval/Date); no RTL `waitFor`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import PodsUsageTable from "./PodsUsageTable";
import { USAGE_CPU_HEADER, USAGE_MEM_HEADER } from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow, PodUsageList, PodUsageListArgs } from "../lib/api";
import { MOCK_METRICS_HINT, MOCK_POD_USAGE } from "../lib/metrics/fixtures";
import { USAGE_LIST_ERROR_HINT, type LoadUsageList } from "../lib/metrics/usePodUsageList";

const T0 = new Date("2026-11-13T10:00:00Z").getTime();
const PODS: PodRow[] = MOCK_PODS.slice(0, 3);
const Q8F2J = MOCK_PODS[1];
const ARGS: PodUsageListArgs = { clusterId: "kind-k8x-test", namespace: "checkout", allNamespaces: false, labelSelector: null };
const ARGS_ALL: PodUsageListArgs = { ...ARGS, namespace: null, allNamespaces: true };

function available(truncated = false): PodUsageList {
  return {
    source: "metricsServer",
    state: { state: "available" },
    items: Object.values(MOCK_POD_USAGE).map((u) =>
      structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
    ),
    truncated,
  };
}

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

type Extra = { usageArgs?: PodUsageListArgs | null; usageRefreshToken?: number };

function view(load: LoadUsageList, extra: Extra = {}) {
  const props = (e: Extra) => ({
    pods: PODS,
    usageArgs: e.usageArgs === undefined ? ARGS : e.usageArgs,
    usageRefreshToken: e.usageRefreshToken ?? 0,
    loadUsageList: load,
  });
  const r = render(<PodsUsageTable {...props(extra)} />);
  return { ...r, update: (e: Extra) => r.rerender(<PodsUsageTable {...props(e)} />) };
}

const hasUsageColumns = () => screen.queryByRole("columnheader", { name: USAGE_CPU_HEADER }) !== null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PodsUsageTable — columns", () => {
  it("columns (dashes) and no notice before the first result", () => {
    const load = vi.fn<LoadUsageList>(() => new Promise<PodUsageList>(() => undefined));
    view(load);
    expect(screen.getByTestId("pods-table")).toBeTruthy();
    expect(hasUsageColumns()).toBe(true); // CS-40 I-3: D2 reverses Q7
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
    expect(load).toHaveBeenCalledWith(ARGS);
  });

  it("available → CPU/MEM columns with values; no notice", async () => {
    view(vi.fn<LoadUsageList>(async () => available()));
    await flush();
    expect(hasUsageColumns()).toBe(true);
    expect(screen.getByRole("columnheader", { name: USAGE_MEM_HEADER })).toBeTruthy();
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("140m");
    expect(screen.getByTestId(`pod-mem-${Q8F2J.name}`).textContent).toBe("176Mi");
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
  });

  it("the tooltip age follows the time since the list arrived", async () => {
    const { update } = view(vi.fn<LoadUsageList>(async () => available()));
    await flush();
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).getAttribute("title")).toBe(
      "140m · metrics-server · 30s window · 12s ago",
    );
    await flush(5_000);
    update({});
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).getAttribute("title")).toBe(
      "140m · metrics-server · 30s window · 17s ago",
    );
  });

  it("columns stay once shown: a later unavailable refresh shows — + reason, no notice", async () => {
    const load = vi.fn<LoadUsageList>().mockResolvedValueOnce(available()).mockResolvedValue(structuredClone(UNAVAILABLE));
    view(load);
    await flush();
    await flush(16_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(hasUsageColumns()).toBe(true);
    const cell = screen.getByTestId(`pod-cpu-${Q8F2J.name}`);
    expect(cell.textContent).toBe("—");
    expect(cell.getAttribute("title")).toBe(`metrics-server not available — ${MOCK_METRICS_HINT}`);
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
  });

  it("passes PodsTable props through (Actions column)", async () => {
    render(
      <PodsUsageTable
        pods={PODS}
        usageArgs={ARGS}
        usageRefreshToken={0}
        loadUsageList={async () => available()}
        onOpenLogs={() => undefined}
      />,
    );
    await flush();
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeTruthy();
    expect(hasUsageColumns()).toBe(true);
  });
});

describe("PodsUsageTable — no metrics-server (ruling Q7)", () => {
  it("never available → columns kept with dashes + one notice (reason — hint)", async () => {
    view(vi.fn<LoadUsageList>(async () => structuredClone(UNAVAILABLE)));
    await flush();
    // CS-40 I-3: D2 reverses Q7 — columns render, cells are dashes, header says why.
    expect(hasUsageColumns()).toBe(true);
    expect(screen.getByRole("columnheader", { name: USAGE_CPU_HEADER }).getAttribute("title")).toBe("Requires metrics-server");
    const notice = screen.getByTestId("pods-usage-notice");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toContain(`metrics-server not available — ${MOCK_METRICS_HINT}`);
    expect(screen.getByTestId(`pod-cpu-${Q8F2J.name}`).textContent).toBe("—");
  });

  it("Dismiss hides the notice for this scope, also across later polls", async () => {
    const load = vi.fn<LoadUsageList>(async () => structuredClone(UNAVAILABLE));
    view(load);
    await flush();
    fireEvent.click(screen.getByTestId("pods-usage-notice-dismiss"));
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
    await flush(16_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
    expect(hasUsageColumns()).toBe(true); // CS-40 I-3
  });

  it("a new scope shows the notice again", async () => {
    const load = vi.fn<LoadUsageList>(async () => structuredClone(UNAVAILABLE));
    const { update } = view(load);
    await flush();
    fireEvent.click(screen.getByTestId("pods-usage-notice-dismiss"));
    update({ usageArgs: ARGS_ALL });
    await flush();
    expect(load).toHaveBeenLastCalledWith(ARGS_ALL);
    expect(screen.getByTestId("pods-usage-notice")).toBeTruthy();
  });

  it("metrics-server appears later → columns appear, notice goes away", async () => {
    const load = vi.fn<LoadUsageList>().mockResolvedValueOnce(structuredClone(UNAVAILABLE)).mockResolvedValue(available());
    view(load);
    await flush();
    expect(screen.getByTestId("pods-usage-notice")).toBeTruthy();
    await flush(16_000);
    expect(hasUsageColumns()).toBe(true);
    expect(screen.queryByTestId("pods-usage-notice")).toBeNull();
  });

  it("a rejected list call → notice with the static error copy, never the error text", async () => {
    const marker = "MARKER-ipc-text";
    view(vi.fn<LoadUsageList>(async () => Promise.reject({ kind: "notFound", message: marker })));
    await flush();
    const notice = screen.getByTestId("pods-usage-notice");
    expect(notice.textContent).toContain(`metrics request failed — ${USAGE_LIST_ERROR_HINT}`);
    expect(document.body.textContent).not.toContain(marker);
    expect(hasUsageColumns()).toBe(true); // CS-40 I-3
  });

  it("notice hint is inert text", async () => {
    const evil: PodUsageList = {
      ...structuredClone(UNAVAILABLE),
      state: { state: "unavailable", reason: "error", hint: "<img src=x onerror=alert(1)>" },
    };
    view(vi.fn<LoadUsageList>(async () => evil));
    await flush();
    const notice = screen.getByTestId("pods-usage-notice");
    expect(notice.querySelector("img")).toBeNull();
    expect(notice.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("PodsUsageTable — truncation and refresh", () => {
  it("truncated list → a note with the item count", async () => {
    view(vi.fn<LoadUsageList>(async () => available(true)));
    await flush();
    expect(screen.getByTestId("pods-usage-truncated").textContent).toBe(
      "Usage shown for 2 pods only — the metrics list was truncated.",
    );
    expect(screen.getByTestId("pods-usage-truncated").getAttribute("role")).toBe("status");
  });

  it("no truncated note for a complete list", async () => {
    view(vi.fn<LoadUsageList>(async () => available(false)));
    await flush();
    expect(screen.queryByTestId("pods-usage-truncated")).toBeNull();
  });

  it("usageRefreshToken bump → manual reload (≥ 1 s after the previous start)", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { update } = view(load);
    await flush(2_000);
    update({ usageRefreshToken: 1 });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("usageArgs null → no call, no columns", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    view(load, { usageArgs: null });
    await flush(30_000);
    expect(load).not.toHaveBeenCalled();
    expect(hasUsageColumns()).toBe(false);
  });

  it("unmount stops polling", async () => {
    const load = vi.fn<LoadUsageList>(async () => available());
    const { unmount } = view(load);
    await flush();
    unmount();
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
