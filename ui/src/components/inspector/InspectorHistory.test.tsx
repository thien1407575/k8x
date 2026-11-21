/**
 * CS-32 slice 32-3 acceptance tests — `InspectorHistory` (ui-ux.md §3-§7;
 * g2-review G2-32-2 LOW-1 / N1 / N3). READ-ONLY for implementers.
 *
 * Test ids (frozen):
 *   inspector-history                      <section> named by an <h3>History</h3>
 *   history-no-target                      "No Prometheus selected."
 *   history-find                           "Find Prometheus" button (disabled + aria-busy while discovering)
 *   history-discover-skeleton              3 rows, only after 200 ms of discovery
 *   history-discover-list / history-candidate-<i>   candidate buttons, text `ns/svc:port`
 *   history-discover-empty / history-discover-unavailable
 *   history-target-input / history-target-use / history-target-error
 *   history-target                         source line incl. `ns/svc:port`; history-change-target button
 *   history-windows (radiogroup, radios `15m|1h|6h|24h`), history-metrics (tablist, tabs CPU|Memory|Throttling)
 *   history-loading (role=status, only after 200 ms), history-banner (role alert|status), history-retry
 *   history-chart (HistoryChart), history-caption, history-truncated
 *   history-promql (<code>), history-copy-promql, history-copy-status, history-refresh
 *   history-throttle-nolimit-<container>, history-throttle-none
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import InspectorHistory, { type InspectorHistoryProps, type LoadDiscover } from "./InspectorHistory";
import type { LoadHistory } from "../../lib/metrics/useHistory";
import { getTarget, resetTargets, setTarget } from "../../lib/metrics/promTarget";
import { DISCOVERY_FORBIDDEN_HINT, HISTORY_REFRESH_FLOOR_MS, sourceLabel } from "../../lib/metrics/history";
import {
  PROM_DISCOVERY_EMPTY,
  PROM_DISCOVERY_ERROR,
  PROM_DISCOVERY_FORBIDDEN,
  PROM_DISCOVERY_ONE,
  PROM_HISTORY_CPU,
  PROM_HISTORY_FORBIDDEN,
  PROM_HISTORY_MEM,
  PROM_HISTORY_NO_DATA,
  PROM_HISTORY_NOT_FOUND,
  PROM_HISTORY_THROTTLE,
  PROM_PROXY_FORBIDDEN_HINT,
  PROM_TARGET_SPEC,
} from "../../lib/metrics/fixtures";
import type { PromHistory } from "../../lib/api";

const CLUSTER = "prod-eu-west";
const POD = "checkout-api-7d9f8b6c4-x2k9p";
const CONTAINERS = [
  { name: "api", cpuLimitMillis: 500 },
  { name: "sidecar", cpuLimitMillis: null },
];

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const byMetric: LoadHistory = async (_c, _t, r) =>
  structuredClone(
    r.metric === "memoryWorkingSet" ? PROM_HISTORY_MEM : r.metric === "cpuThrottling" ? PROM_HISTORY_THROTTLE : PROM_HISTORY_CPU,
  );

function setup(over: Partial<InspectorHistoryProps> & { history?: LoadHistory; discover?: LoadDiscover } = {}) {
  const loadHistory = vi.fn<LoadHistory>(over.history ?? byMetric);
  const loadDiscover = vi.fn<LoadDiscover>(over.discover ?? (async () => structuredClone(PROM_DISCOVERY_ONE)));
  const copy = vi.fn<(t: string) => Promise<void>>(async () => {});
  const props: InspectorHistoryProps = {
    clusterId: CLUSTER,
    namespace: "checkout",
    pod: POD,
    containers: CONTAINERS,
    reloadToken: 0,
    loadDiscover,
    loadHistory,
    copy,
    ...over,
  };
  // `history` / `discover` are test-only conveniences, not props.
  delete (props as { history?: unknown }).history;
  delete (props as { discover?: unknown }).discover;
  loadHistory.mockName("loadHistory");
  const utils = render(<InspectorHistory {...props} loadHistory={loadHistory} loadDiscover={loadDiscover} copy={copy} />);
  const update = (next: Partial<InspectorHistoryProps>) =>
    utils.rerender(<InspectorHistory {...props} {...next} loadHistory={loadHistory} loadDiscover={loadDiscover} copy={copy} />);
  return { ...utils, loadHistory, loadDiscover, copy, rerender: update };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const click = (el: HTMLElement) => fireEvent.click(el);
const radio = (name: string) => screen.getByRole("radio", { name });
const tab = (name: string) => screen.getByRole("tab", { name });

beforeEach(() => {
  resetTargets();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("InspectorHistory — frame and no-target state", () => {
  it("is a section named History with an <h3>", async () => {
    setup();
    await flush();
    const section = screen.getByTestId("inspector-history");
    expect(section.tagName.toLowerCase()).toBe("section");
    expect(screen.getByRole("region", { name: "History" })).toBe(section);
    expect(within(section).getByRole("heading", { level: 3 }).textContent).toBe("History");
  });

  it("no target: prompt + Find button + manual field + Use; nothing is requested", async () => {
    const { loadHistory, loadDiscover } = setup();
    await flush(5_000);
    expect(screen.getByTestId("history-no-target").textContent).toBe("No Prometheus selected.");
    expect(screen.getByTestId("history-find").textContent).toBe("Find Prometheus");
    const input = screen.getByTestId("history-target-input") as HTMLInputElement;
    expect(input.placeholder).toBe("namespace/service:port");
    expect(screen.getByTestId("history-target-use").textContent).toBe("Use");
    expect(loadHistory).not.toHaveBeenCalled();
    expect(loadDiscover).not.toHaveBeenCalled(); // discovery only on the user's click
    expect(screen.queryByTestId("history-chart")).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("a target already chosen in this session loads history without discovery", async () => {
    setTarget(CLUSTER, PROM_TARGET_SPEC);
    const { loadHistory, loadDiscover } = setup();
    await flush();
    expect(loadDiscover).not.toHaveBeenCalled();
    expect(loadHistory).toHaveBeenCalledTimes(1);
    expect(loadHistory).toHaveBeenCalledWith(CLUSTER, PROM_TARGET_SPEC, {
      selector: { namespace: "checkout", pods: [POD] },
      metric: "cpuUsage",
      window: "1h",
    });
    expect(screen.getByTestId("history-target").textContent).toContain(PROM_TARGET_SPEC);
    expect(screen.queryByTestId("history-no-target")).toBeNull();
  });

  it("the target is per cluster: another cluster starts with no target and no request", async () => {
    setTarget(CLUSTER, PROM_TARGET_SPEC);
    const { loadHistory, rerender } = setup();
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(1);
    rerender({ clusterId: "other-cluster" });
    await flush();
    expect(screen.getByTestId("history-no-target")).toBeTruthy();
    expect(loadHistory).toHaveBeenCalledTimes(1);
  });
});

describe("InspectorHistory — discovery", () => {
  it("Find calls discovery once; the button is disabled + aria-busy; the skeleton shows only after 200 ms", async () => {
    const d = deferred<typeof PROM_DISCOVERY_ONE>();
    const { loadDiscover } = setup({ discover: () => d.promise });
    click(screen.getByTestId("history-find"));
    await flush();
    expect(loadDiscover).toHaveBeenCalledTimes(1);
    expect(loadDiscover).toHaveBeenCalledWith(CLUSTER);
    const find = screen.getByTestId("history-find") as HTMLButtonElement;
    expect(find.disabled).toBe(true);
    expect(find.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByTestId("history-discover-skeleton")).toBeNull();
    await flush(250);
    expect(within(screen.getByTestId("history-discover-skeleton")).getAllByRole("presentation").length).toBeGreaterThanOrEqual(0);
    expect(screen.getByTestId("history-discover-skeleton")).toBeTruthy();
    click(find); // disabled: no second call
    await flush();
    expect(loadDiscover).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(structuredClone(PROM_DISCOVERY_ONE)));
    expect(screen.queryByTestId("history-discover-skeleton")).toBeNull();
    expect((screen.getByTestId("history-find") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId("history-find").getAttribute("aria-busy")).not.toBe("true");
  });

  it("lists candidates as `namespace/service:port`; choosing one stores the target and loads history", async () => {
    const { loadHistory } = setup();
    click(screen.getByTestId("history-find"));
    await flush();
    const list = screen.getByTestId("history-discover-list");
    expect(within(list).getAllByTestId(/^history-candidate-\d+$/)).toHaveLength(1);
    expect(screen.getByTestId("history-candidate-0").textContent).toContain(PROM_TARGET_SPEC);
    click(screen.getByTestId("history-candidate-0"));
    await flush();
    expect(getTarget(CLUSTER)).toBe(PROM_TARGET_SPEC);
    expect(loadHistory).toHaveBeenCalledTimes(1);
    expect(loadHistory.mock.calls[0][1]).toBe(PROM_TARGET_SPEC);
    expect(screen.getByTestId("history-target").textContent).toContain(PROM_TARGET_SPEC);
    expect(screen.queryByTestId("history-discover-list")).toBeNull();
  });

  it("empty discovery: static copy and the manual field stays available", async () => {
    setup({ discover: async () => structuredClone(PROM_DISCOVERY_EMPTY) });
    click(screen.getByTestId("history-find"));
    await flush();
    expect(screen.getByTestId("history-discover-empty").textContent).toBe(
      "No Prometheus found by label — enter namespace/service:port.",
    );
    expect(screen.getByTestId("history-target-input")).toBeTruthy();
  });

  it("G2-32-2 LOW-1: forbidden discovery shows the discovery-specific hint, not the services/proxy hint", async () => {
    setup({ discover: async () => structuredClone(PROM_DISCOVERY_FORBIDDEN) });
    click(screen.getByTestId("history-find"));
    await flush();
    const box = screen.getByTestId("history-discover-unavailable");
    expect(box.textContent).toContain("—");
    expect(box.textContent).toContain(DISCOVERY_FORBIDDEN_HINT);
    expect(box.textContent).not.toContain("services/proxy");
    expect(box.textContent).not.toContain(PROM_PROXY_FORBIDDEN_HINT);
    expect(screen.getByTestId("history-target-input")).toBeTruthy(); // manual entry offered
    expect(screen.getByTestId("history-target-use")).toBeTruthy();
  });

  it("other unavailable discovery reasons show `—` + the static hint", async () => {
    setup({ discover: async () => structuredClone(PROM_DISCOVERY_ERROR) });
    click(screen.getByTestId("history-find"));
    await flush();
    const box = screen.getByTestId("history-discover-unavailable");
    expect(box.textContent).toContain("—");
    expect(box.textContent).toContain("no response in time — retry");
  });

  it("a rejected discovery shows a static unavailable state, never the error text", async () => {
    setup({ discover: async () => Promise.reject({ kind: "notFound", message: "MARKER-discover-error" }) });
    click(screen.getByTestId("history-find"));
    await flush();
    const box = screen.getByTestId("history-discover-unavailable");
    expect(box.textContent).toContain("—");
    expect(box.textContent).not.toContain("MARKER");
    expect(screen.getByTestId("history-target-input")).toBeTruthy();
  });

  it("candidate and hint text is rendered as text, never HTML", async () => {
    setup({
      discover: async () => ({
        state: { state: "unavailable", reason: "error", hint: "<img src=x onerror=1>boom" },
        candidates: [],
        truncated: false,
      }),
    });
    click(screen.getByTestId("history-find"));
    await flush();
    const box = screen.getByTestId("history-discover-unavailable");
    expect(box.querySelector("img")).toBeNull();
    expect(box.textContent).toContain("<img src=x onerror=1>boom");
  });
});

describe("InspectorHistory — manual target", () => {
  it("a valid namespace/service:port is stored and loads history; Enter = Use", async () => {
    const { loadHistory } = setup();
    const input = screen.getByTestId("history-target-input");
    fireEvent.change(input, { target: { value: "  obs/thanos-query:web  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await flush();
    expect(getTarget(CLUSTER)).toBe("obs/thanos-query:web");
    expect(loadHistory).toHaveBeenCalledTimes(1);
    expect(loadHistory.mock.calls[0][1]).toBe("obs/thanos-query:web");
  });

  it("the Use button works too", async () => {
    const { loadHistory } = setup();
    fireEvent.change(screen.getByTestId("history-target-input"), { target: { value: "obs/prom:9090" } });
    click(screen.getByTestId("history-target-use"));
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(1);
    expect(loadHistory.mock.calls[0][1]).toBe("obs/prom:9090");
  });

  it("an invalid value shows a static alert that never echoes the input; nothing is stored or requested", async () => {
    const { loadHistory } = setup();
    const input = screen.getByTestId("history-target-input");
    fireEvent.change(input, { target: { value: "http://SECRET-HOST/x:1" } });
    click(screen.getByTestId("history-target-use"));
    await flush();
    const err = screen.getByTestId("history-target-error");
    expect(err.getAttribute("role")).toBe("alert");
    expect(err.textContent).toContain("namespace/service:port");
    expect(err.textContent).not.toContain("SECRET");
    expect(getTarget(CLUSTER)).toBeNull();
    expect(loadHistory).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "obs/prom:9090" } });
    click(screen.getByTestId("history-target-use"));
    await flush();
    expect(screen.queryByTestId("history-target-error")).toBeNull();
    expect(loadHistory).toHaveBeenCalledTimes(1);
  });
});

describe("InspectorHistory — change target", () => {
  it("Change reopens the picker (target kept until a new one is chosen); Esc closes it", async () => {
    setTarget(CLUSTER, PROM_TARGET_SPEC);
    const { loadHistory } = setup();
    await flush();
    click(screen.getByTestId("history-change-target"));
    await flush();
    expect(screen.getByTestId("history-find")).toBeTruthy();
    expect(screen.getByTestId("history-target-input")).toBeTruthy();
    expect(getTarget(CLUSTER)).toBe(PROM_TARGET_SPEC);
    fireEvent.keyDown(screen.getByTestId("history-target-input"), { key: "Escape" });
    await flush();
    expect(screen.queryByTestId("history-find")).toBeNull();
    expect(screen.getByTestId("history-target").textContent).toContain(PROM_TARGET_SPEC);
    expect(loadHistory).toHaveBeenCalledTimes(1);
  });

  it("choosing a different target reloads for it", async () => {
    setTarget(CLUSTER, PROM_TARGET_SPEC);
    const { loadHistory } = setup();
    await flush();
    click(screen.getByTestId("history-change-target"));
    fireEvent.change(screen.getByTestId("history-target-input"), { target: { value: "obs/thanos:web" } });
    click(screen.getByTestId("history-target-use"));
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(2);
    expect(loadHistory.mock.calls[1][1]).toBe("obs/thanos:web");
    expect(getTarget(CLUSTER)).toBe("obs/thanos:web");
  });
});

describe("InspectorHistory — window chips and metric tabs", () => {
  beforeEach(() => setTarget(CLUSTER, PROM_TARGET_SPEC));

  it("defaults to 1h / CPU with the right ARIA state", async () => {
    setup();
    await flush();
    expect(screen.getByTestId("history-windows").getAttribute("role")).toBe("radiogroup");
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual(["15m", "1h", "6h", "24h"]);
    expect(radio("1h").getAttribute("aria-checked")).toBe("true");
    expect(radio("6h").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByTestId("history-metrics").getAttribute("role")).toBe("tablist");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["CPU", "Memory", "Throttling"]);
    expect(tab("CPU").getAttribute("aria-selected")).toBe("true");
    expect(tab("Memory").getAttribute("aria-selected")).toBe("false");
  });

  it("choosing a window requests it", async () => {
    const { loadHistory } = setup();
    await flush();
    click(radio("6h"));
    await flush();
    expect(radio("6h").getAttribute("aria-checked")).toBe("true");
    expect(radio("1h").getAttribute("aria-checked")).toBe("false");
    expect(loadHistory).toHaveBeenCalledTimes(2);
    expect(loadHistory.mock.calls[1][2]).toEqual({
      selector: { namespace: "checkout", pods: [POD] },
      metric: "cpuUsage",
      window: "6h",
    });
  });

  it("arrow keys move the window selection (radiogroup)", async () => {
    const { loadHistory } = setup();
    await flush();
    radio("1h").focus();
    fireEvent.keyDown(radio("1h"), { key: "ArrowRight" });
    await flush();
    expect(radio("6h").getAttribute("aria-checked")).toBe("true");
    expect(loadHistory.mock.calls[1][2].window).toBe("6h");
    fireEvent.keyDown(radio("6h"), { key: "ArrowLeft" });
    await flush();
    expect(radio("1h").getAttribute("aria-checked")).toBe("true");
  });

  it("choosing Memory requests memoryWorkingSet and the caption says `working set`", async () => {
    const { loadHistory } = setup();
    await flush();
    click(tab("Memory"));
    await flush();
    expect(tab("Memory").getAttribute("aria-selected")).toBe("true");
    expect(loadHistory.mock.calls[1][2].metric).toBe("memoryWorkingSet");
    expect(screen.getByTestId("history-caption").textContent).toContain(sourceLabel(PROM_HISTORY_MEM));
    expect(screen.getByTestId("history-caption").textContent).toContain("latest api 256Mi");
  });

  it("arrow keys move the metric tab selection", async () => {
    const { loadHistory } = setup();
    await flush();
    fireEvent.keyDown(tab("CPU"), { key: "ArrowRight" });
    await flush();
    expect(tab("Memory").getAttribute("aria-selected")).toBe("true");
    expect(loadHistory.mock.calls[1][2].metric).toBe("memoryWorkingSet");
  });
});

describe("InspectorHistory — loading and ok states", () => {
  beforeEach(() => setTarget(CLUSTER, PROM_TARGET_SPEC));

  it("loading placeholder only after 200 ms (no spinner flash), role=status", async () => {
    const d = deferred<PromHistory>();
    setup({ history: () => d.promise });
    await flush(100);
    expect(screen.queryByTestId("history-loading")).toBeNull();
    await flush(150);
    const loading = screen.getByTestId("history-loading");
    expect(loading.getAttribute("role")).toBe("status");
    expect(screen.queryByTestId("history-chart")).toBeNull();
    await act(async () => d.resolve(structuredClone(PROM_HISTORY_CPU)));
    expect(screen.queryByTestId("history-loading")).toBeNull();
    expect(screen.getByTestId("history-chart")).toBeTruthy();
  });

  it("a fast load never shows the loading placeholder", async () => {
    setup();
    await flush(50);
    expect(screen.queryByTestId("history-loading")).toBeNull();
    expect(screen.getByTestId("history-chart")).toBeTruthy();
  });

  it("ok: chart + legend + caption with the source label and the latest value per container", async () => {
    setup();
    await flush();
    const svg = screen.getByTestId("history-chart");
    expect(svg.getAttribute("aria-label")).toContain(POD);
    expect(within(screen.getByTestId("history-legend")).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["api", "sidecar"]);
    const caption = screen.getByTestId("history-caption").textContent ?? "";
    expect(caption).toContain("prometheus · rate[5m] · 1 h · step 15 s");
    expect(caption).toContain("latest");
    expect(caption).toContain("api 250m");
    expect(caption).toContain("sidecar 12m");
    expect(screen.queryByTestId("history-banner")).toBeNull();
    expect(screen.queryByTestId("history-truncated")).toBeNull();
  });

  it("truncated: a static note mentioning both caps", async () => {
    setup({ history: async () => ({ ...structuredClone(PROM_HISTORY_CPU), truncated: true }) });
    await flush();
    const note = screen.getByTestId("history-truncated");
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toContain("8");
    expect(note.textContent).toContain("1500");
  });

  it("the query is shown as text in a <code> and Copy PromQL writes exactly it", async () => {
    const { copy } = setup();
    await flush();
    expect(screen.getByTestId("history-promql").tagName.toLowerCase()).toBe("code");
    expect(screen.getByTestId("history-promql").textContent).toBe(PROM_HISTORY_CPU.promql);
    click(screen.getByTestId("history-copy-promql"));
    await flush();
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith(PROM_HISTORY_CPU.promql);
    expect(screen.getByTestId("history-copy-status").textContent).toBe("Copied");
  });

  it("a failed copy says so, without throwing", async () => {
    const { copy } = setup();
    copy.mockRejectedValueOnce(new Error("denied"));
    await flush();
    click(screen.getByTestId("history-copy-promql"));
    await flush();
    expect(screen.getByTestId("history-copy-status").textContent).toBe("Copy failed");
  });

  it("duplicate container names (N1) and an empty series (N3) render without error", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = structuredClone(PROM_HISTORY_CPU);
    h.series = [
      { container: "app", points: h.series[0].points },
      { container: "app", points: h.series[1].points },
      { container: "empty", points: [] },
    ];
    setup({ history: async () => h });
    await flush();
    expect(screen.getAllByTestId(/^history-legend-\d+$/)).toHaveLength(3);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("InspectorHistory — unavailable states (static `—` + hint)", () => {
  beforeEach(() => setTarget(CLUSTER, PROM_TARGET_SPEC));

  it("no data: role=status, `—`, the hint, never an empty chart", async () => {
    setup({ history: async () => structuredClone(PROM_HISTORY_NO_DATA) });
    await flush();
    const b = screen.getByTestId("history-banner");
    expect(b.getAttribute("role")).toBe("status");
    expect(b.textContent).toContain("—");
    expect(b.textContent).toContain("No data");
    expect(b.textContent).toContain("cAdvisor");
    expect(screen.queryByTestId("history-chart")).toBeNull();
    expect(screen.queryByTestId("history-caption")).toBeNull();
  });

  it("forbidden (history path): role=alert with the services/proxy hint, Retry + Change target", async () => {
    setup({ history: async () => structuredClone(PROM_HISTORY_FORBIDDEN) });
    await flush();
    const b = screen.getByTestId("history-banner");
    expect(b.getAttribute("role")).toBe("alert");
    expect(b.textContent).toContain("—");
    expect(b.textContent).toContain("services/proxy");
    expect(screen.queryByTestId("history-chart")).toBeNull();
    expect(screen.getByTestId("history-retry").textContent).toBe("Retry");
    expect(screen.getByTestId("history-change-target")).toBeTruthy();
  });

  it("serviceNotFound shows its own title and hint", async () => {
    setup({ history: async () => structuredClone(PROM_HISTORY_NOT_FOUND) });
    await flush();
    const b = screen.getByTestId("history-banner");
    expect(b.textContent).toContain("namespace/service:port");
    expect(b.getAttribute("role")).toBe("alert");
  });

  it("a rejected request becomes a static error banner without the error text", async () => {
    setup({ history: async () => Promise.reject({ kind: "notFound", message: "MARKER-ipc-error" }) });
    await flush();
    const b = screen.getByTestId("history-banner");
    expect(b.textContent).toContain("—");
    expect(b.textContent).not.toContain("MARKER");
  });

  it("a hint is rendered as text, never HTML", async () => {
    const h = structuredClone(PROM_HISTORY_FORBIDDEN);
    h.state = { state: "unavailable", reason: "forbidden", hint: "<b>bold</b><img src=x onerror=1>" };
    setup({ history: async () => h });
    await flush();
    const b = screen.getByTestId("history-banner");
    expect(b.querySelector("b, img")).toBeNull();
    expect(b.textContent).toContain("<b>bold</b>");
  });

  it("Retry reloads (allowed 1 s after the failure) and recovers", async () => {
    const loadHistory = vi
      .fn<LoadHistory>()
      .mockResolvedValueOnce(structuredClone(PROM_HISTORY_FORBIDDEN))
      .mockResolvedValue(structuredClone(PROM_HISTORY_CPU));
    setup({ history: loadHistory });
    await flush(1_100);
    click(screen.getByTestId("history-retry"));
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("history-banner")).toBeNull();
    expect(screen.getByTestId("history-chart")).toBeTruthy();
  });

  it("Change target from an error state opens the picker", async () => {
    setup({ history: async () => structuredClone(PROM_HISTORY_FORBIDDEN) });
    await flush();
    click(screen.getByTestId("history-change-target"));
    await flush();
    expect(screen.getByTestId("history-target-input")).toBeTruthy();
    expect(screen.getByTestId("history-find")).toBeTruthy();
  });
});

describe("InspectorHistory — throttling needs a CPU limit (Q14)", () => {
  beforeEach(() => setTarget(CLUSTER, PROM_TARGET_SPEC));

  it("limited container: chart; unlimited container: `no CPU limit — n/a` row and no line", async () => {
    const { loadHistory } = setup();
    await flush();
    click(tab("Throttling"));
    await flush();
    expect(loadHistory.mock.calls[1][2].metric).toBe("cpuThrottling");
    expect(screen.getByTestId("history-throttle-nolimit-sidecar").textContent).toContain("sidecar");
    expect(screen.getByTestId("history-throttle-nolimit-sidecar").textContent).toContain("no CPU limit — n/a");
    expect(screen.queryByTestId("history-throttle-nolimit-api")).toBeNull();
    // only the limited container is drawn
    expect(within(screen.getByTestId("history-legend")).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["api"]);
    expect(screen.getByTestId("history-caption").textContent).toContain("api 12 %");
    expect(screen.getByTestId("history-caption").textContent).not.toContain("sidecar");
  });

  it("no container has a CPU limit: static note, no chart, no throttling request", async () => {
    const { loadHistory } = setup({
      containers: [
        { name: "api", cpuLimitMillis: null },
        { name: "sidecar", cpuLimitMillis: null },
      ],
    });
    await flush();
    click(tab("Throttling"));
    await flush();
    expect(screen.getByTestId("history-throttle-none").textContent).toBe(
      "No container has a CPU limit — throttling does not apply.",
    );
    expect(screen.queryByTestId("history-chart")).toBeNull();
    expect(loadHistory.mock.calls.every((c) => c[2].metric !== "cpuThrottling")).toBe(true);
    // switching back to CPU draws normally
    click(tab("CPU"));
    await flush();
    expect(screen.queryByTestId("history-throttle-none")).toBeNull();
    expect(screen.getByTestId("history-chart")).toBeTruthy();
  });

  it("CPU and Memory never show the no-limit rows", async () => {
    setup();
    await flush();
    expect(screen.queryByTestId("history-throttle-nolimit-sidecar")).toBeNull();
    click(tab("Memory"));
    await flush();
    expect(screen.queryByTestId("history-throttle-nolimit-sidecar")).toBeNull();
  });
});

describe("InspectorHistory — refresh (15 s floor) and teardown", () => {
  beforeEach(() => setTarget(CLUSTER, PROM_TARGET_SPEC));

  it("the refresh button is disabled with an explanation for 15 s after a load, then reloads", async () => {
    const { loadHistory } = setup();
    await flush();
    const btn = screen.getByTestId("history-refresh") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe("Refreshes at most every 15 s");
    click(btn);
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(1);
    await flush(HISTORY_REFRESH_FLOOR_MS + 1_100);
    expect((screen.getByTestId("history-refresh") as HTMLButtonElement).disabled).toBe(false);
    click(screen.getByTestId("history-refresh"));
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(2);
  });

  it("an InspectorView Refresh (reloadToken) is a manual refresh: floored while cooling down", async () => {
    const { loadHistory, rerender } = setup();
    await flush();
    rerender({ reloadToken: 1 });
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(1);
    await flush(HISTORY_REFRESH_FLOOR_MS + 1_100);
    rerender({ reloadToken: 2 });
    await flush();
    expect(loadHistory).toHaveBeenCalledTimes(2);
  });

  it("does not poll on its own", async () => {
    const { loadHistory } = setup();
    await flush(5 * 60_000);
    expect(loadHistory).toHaveBeenCalledTimes(1);
  });

  it("unmounting while loading drops the result without a warning", async () => {
    const d = deferred<PromHistory>();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = setup({ history: () => d.promise });
    await flush();
    unmount();
    await act(async () => d.resolve(structuredClone(PROM_HISTORY_CPU)));
    expect(errors).not.toHaveBeenCalled();
  });

  it("never touches web storage", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    setup();
    await flush();
    click(radio("6h"));
    await flush();
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
  });
});
