/**
 * CS-17 Step B acceptance tests — optional metrics-server usage columns in
 * the pods table (openspec/changes/cs-17-pod-metrics/design.md §"Bước B";
 * UXR-30, DECISIONS #30: source + sample time on every number, `—` + reason
 * when missing, never `0`).
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import PodsTable, {
  USAGE_CPU_HEADER,
  USAGE_CPU_HEADER_TITLE,
  USAGE_MEM_HEADER,
  USAGE_MEM_HEADER_TITLE,
  type PodsUsageColumns,
} from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow, PodUsageSummary } from "../lib/api";
import { MOCK_POD_USAGE } from "../lib/metrics/fixtures";
import { indexUsage, reasonLabel, usageCell } from "../lib/metrics/usage";

const X2K9P = MOCK_PODS[0]; // fixture: sample unavailable (noSample)
const Q8F2J = MOCK_PODS[1]; // fixture: sample available, 140m / 176Mi
const ML3X8 = MOCK_PODS[2]; // no fixture entry → no sample
const PODS: PodRow[] = [X2K9P, Q8F2J, ML3X8];

/** List items exactly as the mock `podUsageList` builds them. */
function items(): PodUsageSummary[] {
  return Object.values(MOCK_POD_USAGE).map((u) =>
    structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
  );
}

function availableUsage(elapsedMs = 0, list = items()): PodsUsageColumns {
  return {
    state: { state: "available" },
    index: indexUsage({ source: "metricsServer", state: { state: "available" }, items: list, truncated: false }),
    elapsedMs,
  };
}

const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
const cpu = (pod: PodRow) => screen.getByTestId(`pod-cpu-${pod.name}`);
const mem = (pod: PodRow) => screen.getByTestId(`pod-mem-${pod.name}`);

describe("PodsTable usage columns — presence", () => {
  it("absent `usage` → frozen columns only (no usage cells)", () => {
    render(<PodsTable pods={PODS} />);
    expect(headers()).toEqual(["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"]);
    expect(screen.queryByTestId(`pod-cpu-${Q8F2J.name}`)).toBeNull();
    expect(screen.queryByTestId(`pod-mem-${Q8F2J.name}`)).toBeNull();
  });

  it("given `usage` → CPU / MEM columns right after Restarts, header names the source", () => {
    render(<PodsTable pods={PODS} usage={availableUsage()} />);
    expect(headers()).toEqual([
      "Status",
      "Name",
      "Ready",
      "Restarts",
      USAGE_CPU_HEADER,
      USAGE_MEM_HEADER,
      "Node",
      "IP",
      "Age",
    ]);
    expect(USAGE_CPU_HEADER).toBe("CPU (metrics-server)");
    expect(USAGE_MEM_HEADER).toBe("MEM (metrics-server)");
    const cpuHeader = screen.getByRole("columnheader", { name: USAGE_CPU_HEADER });
    const memHeader = screen.getByRole("columnheader", { name: USAGE_MEM_HEADER });
    expect(cpuHeader.getAttribute("title")).toBe(USAGE_CPU_HEADER_TITLE);
    expect(memHeader.getAttribute("title")).toBe(USAGE_MEM_HEADER_TITLE);
    expect(USAGE_CPU_HEADER_TITLE).toContain("metrics-server");
    expect(USAGE_MEM_HEADER_TITLE).toContain("working set");
  });

  it("keeps the Namespace column (after Name) and the Actions column (last)", () => {
    render(<PodsTable pods={PODS} usage={availableUsage()} showNamespace onOpenLogs={() => undefined} />);
    expect(headers()).toEqual([
      "Status",
      "Name",
      "Namespace",
      "Ready",
      "Restarts",
      USAGE_CPU_HEADER,
      USAGE_MEM_HEADER,
      "Node",
      "IP",
      "Age",
      "Actions",
    ]);
  });

  it("every row has one cell per header (cells line up)", () => {
    render(<PodsTable pods={PODS} usage={availableUsage()} />);
    const row = screen.getByTestId(`pod-row-${Q8F2J.name}`);
    const cells = within(row).getAllByRole("cell");
    expect(cells).toHaveLength(headers().length);
    expect(cells[4]).toBe(cpu(Q8F2J).closest("td"));
    expect(cells[5]).toBe(mem(Q8F2J).closest("td"));
  });
});

describe("PodsTable usage columns — cells (usageCell)", () => {
  it("available sample → value + tooltip with source, window and live age", () => {
    render(<PodsTable pods={PODS} usage={availableUsage(5_000)} />);
    expect(cpu(Q8F2J).textContent).toBe("140m");
    expect(cpu(Q8F2J).getAttribute("title")).toBe("140m · metrics-server · 30s window · 17s ago");
    expect(mem(Q8F2J).textContent).toBe("176Mi");
    expect(mem(Q8F2J).getAttribute("title")).toBe("176Mi working set · metrics-server · 30s window · 17s ago");
  });

  it("a pod without a sample → — with 'no sample for this pod' (never 0)", () => {
    render(<PodsTable pods={PODS} usage={availableUsage()} />);
    expect(cpu(ML3X8).textContent).toBe("—");
    expect(cpu(ML3X8).getAttribute("title")).toBe("no sample for this pod");
    expect(mem(ML3X8).textContent).toBe("—");
  });

  it("a pod whose sample is unavailable → — with reason — hint", () => {
    render(<PodsTable pods={PODS} usage={availableUsage()} />);
    const sample = MOCK_POD_USAGE[X2K9P.name].sample;
    if (sample.state !== "unavailable") throw new Error("fixture changed");
    expect(cpu(X2K9P).textContent).toBe("—");
    expect(cpu(X2K9P).getAttribute("title")).toBe(`${reasonLabel(sample.reason)} — ${sample.hint}`);
    expect(mem(X2K9P).textContent).toBe("—");
  });

  it("state null (not loaded yet) → — 'metrics not loaded'", () => {
    render(<PodsTable pods={PODS} usage={{ state: null, index: new Map(), elapsedMs: 0 }} />);
    expect(cpu(Q8F2J).textContent).toBe("—");
    expect(cpu(Q8F2J).getAttribute("title")).toBe("metrics not loaded");
  });

  it("list unavailable → every cell — with the list reason", () => {
    const state = { state: "unavailable" as const, reason: "forbidden" as const, hint: "grant get/list on pods.metrics.k8s.io (RBAC)" };
    render(<PodsTable pods={PODS} usage={{ state, index: new Map(), elapsedMs: 0 }} />);
    for (const pod of PODS) {
      expect(cpu(pod).textContent).toBe("—");
      expect(cpu(pod).getAttribute("title")).toBe("no permission for metrics.k8s.io — grant get/list on pods.metrics.k8s.io (RBAC)");
      expect(mem(pod).textContent).toBe("—");
    }
  });

  it("matches usageCell for every row and kind", () => {
    const usage = availableUsage(2_000);
    render(<PodsTable pods={PODS} usage={usage} />);
    for (const pod of PODS) {
      const s = usage.index.get(`${pod.namespace}/${pod.name}`);
      const c = usageCell(s, "cpu", usage.state, usage.elapsedMs);
      const m = usageCell(s, "memory", usage.state, usage.elapsedMs);
      expect(cpu(pod).textContent).toBe(c.text);
      expect(cpu(pod).getAttribute("title")).toBe(c.title);
      expect(mem(pod).textContent).toBe(m.text);
      expect(mem(pod).getAttribute("title")).toBe(m.title);
    }
  });

  it("joins by namespace/name — a same-named pod in another namespace has no sample", () => {
    const other: PodRow = { ...Q8F2J, namespace: "payments" };
    render(<PodsTable pods={[other]} usage={availableUsage()} showNamespace />);
    expect(cpu(other).textContent).toBe("—");
    expect(cpu(other).getAttribute("title")).toBe("no sample for this pod");
  });

  it("a real zero stays a number (0m), a missing one is —", () => {
    const list = items();
    list[0].usage = { cpuMillis: 0, memoryBytes: null };
    render(<PodsTable pods={PODS} usage={availableUsage(0, list)} />);
    expect(cpu(Q8F2J).textContent).toBe("0m");
    expect(mem(Q8F2J).textContent).toBe("—");
  });

  it("untrusted hint text stays inert (text + title only, no markup)", () => {
    const state = { state: "unavailable" as const, reason: "error" as const, hint: "<img src=x onerror=alert(1)>" };
    render(<PodsTable pods={PODS} usage={{ state, index: new Map(), elapsedMs: 0 }} />);
    expect(screen.getByTestId("pods-table").querySelector("img")).toBeNull();
    expect(cpu(Q8F2J).getAttribute("title")).toBe(`${reasonLabel("error")} — <img src=x onerror=alert(1)>`);
  });
});
