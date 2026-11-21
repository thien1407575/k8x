/**
 * Mock-mode fixtures for pod usage (CS-17). Kept out of `mock-data.ts` on
 * purpose (CS-08a edits that file in parallel). Shapes come from the
 * generated bindings; no real cluster data. Pods match `MOCK_PODS`.
 */
import type {
  MetricsSample_Serialize,
  NodeUsageSummary_Serialize,
  PodUsage_Serialize,
  UsageFigures_Serialize,
} from "../bindings";
import type { HistoryPoint_Serialize, PromDiscovery, PromHistory_Serialize } from "../bindings";

const MI = 1024 * 1024;

/**
 * Clusters whose fixture mode behaves like a cluster without metrics-server.
 * Not the current mock context (`kind-k8x-test`), so default `pnpm dev` shows
 * usage; switch to `prod-eu-west` to see the `—` + reason path.
 */
export const MOCK_METRICS_UNAVAILABLE_CLUSTERS: readonly string[] = ["prod-eu-west"];

/** Hint used by fixture-mode unavailable payloads. */
export const MOCK_METRICS_HINT =
  "metrics.k8s.io is not served — install metrics-server (kind: add --kubelet-insecure-tls) and retry";

/** All-unknown figures (no usage, no spec). */
export const EMPTY_FIGURES: UsageFigures_Serialize = {
  usage: { cpuMillis: null, memoryBytes: null },
  requests: { cpuMillis: null, memoryBytes: null },
  limits: { cpuMillis: null, memoryBytes: null },
  pctOfRequest: { cpu: null, memory: null },
  pctOfLimit: { cpu: null, memory: null },
};

export const MOCK_POD_USAGE: Record<string, PodUsage_Serialize> = {
  "checkout-api-6b8d7f5c9-q8f2j": {
    namespace: "checkout",
    name: "checkout-api-6b8d7f5c9-q8f2j",
    source: "metricsServer",
    sample: { state: "available", timestamp: "2026-11-12T09:59:48Z", windowSecs: 30, ageSecs: 12 },
    containers: [
      {
        name: "api",
        role: "main",
        figures: {
          usage: { cpuMillis: 125, memoryBytes: 128 * MI },
          requests: { cpuMillis: 250, memoryBytes: 256 * MI },
          limits: { cpuMillis: 500, memoryBytes: 512 * MI },
          pctOfRequest: { cpu: 50, memory: 50 },
          pctOfLimit: { cpu: 25, memory: 25 },
        },
      },
      {
        name: "envoy",
        role: "sidecar",
        figures: {
          usage: { cpuMillis: 15, memoryBytes: 48 * MI },
          requests: { cpuMillis: 100, memoryBytes: 64 * MI },
          limits: { cpuMillis: null, memoryBytes: 128 * MI },
          pctOfRequest: { cpu: 15, memory: 75 },
          pctOfLimit: { cpu: null, memory: 38 },
        },
      },
    ],
    total: {
      usage: { cpuMillis: 140, memoryBytes: 176 * MI },
      requests: { cpuMillis: 350, memoryBytes: 320 * MI },
      limits: { cpuMillis: null, memoryBytes: 640 * MI },
      pctOfRequest: { cpu: 40, memory: 55 },
      pctOfLimit: { cpu: null, memory: 28 },
    },
    truncated: false,
  },
  "checkout-api-7d9f8b6c4-x2k9p": {
    namespace: "checkout",
    name: "checkout-api-7d9f8b6c4-x2k9p",
    source: "metricsServer",
    sample: {
      state: "unavailable",
      reason: "noSample",
      hint: "metrics-server has no sample for this pod yet — containers may be restarting; retry in ~1 min",
    },
    containers: [
      {
        name: "api",
        role: "main",
        figures: {
          ...EMPTY_FIGURES,
          requests: { cpuMillis: 250, memoryBytes: 256 * MI },
          limits: { cpuMillis: 500, memoryBytes: 256 * MI },
        },
      },
    ],
    total: {
      ...EMPTY_FIGURES,
      requests: { cpuMillis: 250, memoryBytes: 256 * MI },
      limits: { cpuMillis: 500, memoryBytes: 256 * MI },
    },
    truncated: false,
  },
};

// ---------------------------------------------------------------------------
// CS-29a node usage fixtures (slice 29-3; used by the 29-3..29-5 red tests —
// frozen, append-only). Fake numbers, % of ALLOCATABLE. `GI` = 1024 MiB.
// ---------------------------------------------------------------------------
const GI = 1024 * MI;
const NODE_SAMPLE_OK: MetricsSample_Serialize = {
  state: "available",
  timestamp: "2026-11-12T09:59:48Z",
  windowSecs: 20,
  ageSecs: 10,
};

/** 1.5 cores of 2 allocatable (75%); 2Gi of 8Gi (25%). */
export const NODE_USAGE_OK: NodeUsageSummary_Serialize = {
  name: "node-a",
  usage: { cpuMillis: 1500, memoryBytes: 2 * GI },
  allocatable: { cpuMillis: 2000, memoryBytes: 8 * GI },
  pctOfAllocatable: { cpu: 75, memory: 25 },
  sample: NODE_SAMPLE_OK,
};

/** 3 cores of 2 allocatable = 150% (over 100, never clamped). */
export const NODE_USAGE_OVER: NodeUsageSummary_Serialize = {
  name: "node-over",
  usage: { cpuMillis: 3000, memoryBytes: 10 * GI },
  allocatable: { cpuMillis: 2000, memoryBytes: 8 * GI },
  pctOfAllocatable: { cpu: 150, memory: 125 },
  sample: NODE_SAMPLE_OK,
};

/** CPU sample present, memory missing (`null`, never 0). */
export const NODE_USAGE_NO_MEM: NodeUsageSummary_Serialize = {
  name: "node-nomem",
  usage: { cpuMillis: 300, memoryBytes: null },
  allocatable: { cpuMillis: 2000, memoryBytes: 8 * GI },
  pctOfAllocatable: { cpu: 15, memory: null },
  sample: NODE_SAMPLE_OK,
};

/** Usage known, allocatable unknown: usage only, no percent. */
export const NODE_USAGE_NO_ALLOC: NodeUsageSummary_Serialize = {
  name: "node-noalloc",
  usage: { cpuMillis: 500, memoryBytes: GI },
  allocatable: { cpuMillis: null, memoryBytes: null },
  pctOfAllocatable: { cpu: null, memory: null },
  sample: NODE_SAMPLE_OK,
};

/** A real zero is a number (`0m · 0%`), not a missing value. */
export const NODE_USAGE_ZERO: NodeUsageSummary_Serialize = {
  name: "node-zero",
  usage: { cpuMillis: 0, memoryBytes: 0 },
  allocatable: { cpuMillis: 2000, memoryBytes: 8 * GI },
  pctOfAllocatable: { cpu: 0, memory: 0 },
  sample: NODE_SAMPLE_OK,
};

/** Node listed but metrics-server has no sample for it. */
export const NODE_USAGE_NO_SAMPLE: NodeUsageSummary_Serialize = {
  name: "node-nosample",
  usage: { cpuMillis: null, memoryBytes: null },
  allocatable: { cpuMillis: 2000, memoryBytes: 8 * GI },
  pctOfAllocatable: { cpu: null, memory: null },
  sample: {
    state: "unavailable",
    reason: "noSample",
    hint: "metrics-server has no sample for this node yet; retry in ~1 min",
  },
};

// ---------------------------------------------------------------------------
// CS-32 32-3 — Prometheus history fixtures (append-only PROM_* block).
// Fake names only; shapes come from the generated bindings.
// ---------------------------------------------------------------------------

/** Unix seconds, a multiple of 15 (a valid range end). */
export const PROM_END = 1_795_000_020;
export const PROM_START_1H = PROM_END - 3600;
export const PROM_TARGET_SPEC = "monitoring/prometheus-operated:9090";
/** The real Rust `forbidden` hint (history path): mentions `services/proxy`. */
export const PROM_PROXY_FORBIDDEN_HINT =
  "forbidden — needs RBAC get on services/proxy in the target namespace (kubectl auth can-i get services/proxy)";

/** `n` points ending at `PROM_END` with the given step; `null` = gap. */
export function promPoints(values: ReadonlyArray<number | null>, step = 15): HistoryPoint_Serialize[] {
  const first = PROM_END - step * (values.length - 1);
  return values.map((v, i) => ({ t: first + i * step, v }));
}

const promBase = (): Omit<PromHistory_Serialize, "metric" | "rateWindow" | "promql" | "series"> => ({
  source: "prometheus",
  state: { state: "available" },
  window: "1h",
  start: PROM_START_1H,
  end: PROM_END,
  stepSecs: 15,
  truncated: false,
});

/** CPU, two containers; latest api = 0.25 cores, sidecar = 0.012 cores. */
export const PROM_HISTORY_CPU: PromHistory_Serialize = {
  ...promBase(),
  metric: "cpuUsage",
  rateWindow: "5m",
  promql:
    'sum by (container) (rate(container_cpu_usage_seconds_total{namespace="checkout",pod="checkout-api-7d9f8b6c4-x2k9p",container!="",container!="POD"}[5m]))',
  series: [
    { container: "api", points: promPoints([0.1, 0.2, 0.3, 0.25]) },
    { container: "sidecar", points: promPoints([0.01, 0.011, 0.013, 0.012]) },
  ],
};

/** Memory working set; latest api = 256 MiB. */
export const PROM_HISTORY_MEM: PromHistory_Serialize = {
  ...promBase(),
  metric: "memoryWorkingSet",
  rateWindow: null,
  promql:
    'sum by (container) (container_memory_working_set_bytes{namespace="checkout",pod="checkout-api-7d9f8b6c4-x2k9p",container!="",container!="POD"})',
  series: [{ container: "api", points: promPoints([200 * MI, 240 * MI, 256 * MI]) }],
};

/** Throttling ratio; latest api = 0.12 (12 %), sidecar has no limit in the tests. */
export const PROM_HISTORY_THROTTLE: PromHistory_Serialize = {
  ...promBase(),
  metric: "cpuThrottling",
  rateWindow: "5m",
  promql: "sum by (container) (rate(container_cpu_cfs_throttled_periods_total{}[5m])) / sum by (container) (rate(container_cpu_cfs_periods_total{}[5m]))",
  series: [
    { container: "api", points: promPoints([0.05, 0.1, 0.12]) },
    { container: "sidecar", points: promPoints([0, 0, 0]) },
  ],
};

/** One series with a gap in the middle (the line must break). */
export const PROM_HISTORY_GAP: PromHistory_Serialize = {
  ...PROM_HISTORY_CPU,
  series: [{ container: "api", points: promPoints([0.1, 0.2, null, 0.3, 0.4]) }],
};

const promUnavailable = (
  reason: "noData" | "forbidden" | "serviceNotFound" | "timeout",
  hint: string,
): PromHistory_Serialize => ({
  ...promBase(),
  state: { state: "unavailable", reason, hint },
  metric: "cpuUsage",
  rateWindow: "5m",
  promql: "",
  series: [],
});

export const PROM_HISTORY_NO_DATA = promUnavailable(
  "noData",
  "no series for these pods in the window — the pod may be too new, metrics not scraped, or cAdvisor not collected",
);
export const PROM_HISTORY_FORBIDDEN = promUnavailable("forbidden", PROM_PROXY_FORBIDDEN_HINT);
export const PROM_HISTORY_NOT_FOUND = promUnavailable(
  "serviceNotFound",
  "the Service or port does not exist — re-run discovery or fix namespace/service:port",
);

export const PROM_DISCOVERY_ONE: PromDiscovery = {
  state: { state: "available" },
  candidates: [{ target: { namespace: "monitoring", service: "prometheus-operated", port: "9090" } }],
  truncated: false,
};
export const PROM_DISCOVERY_EMPTY: PromDiscovery = { state: { state: "available" }, candidates: [], truncated: false };
/** Discovery lists Services cluster-wide; Rust maps 401/403 to the services/proxy hint (G2-32-2 LOW-1). */
export const PROM_DISCOVERY_FORBIDDEN: PromDiscovery = {
  state: { state: "unavailable", reason: "forbidden", hint: PROM_PROXY_FORBIDDEN_HINT },
  candidates: [],
  truncated: false,
};
export const PROM_DISCOVERY_ERROR: PromDiscovery = {
  state: { state: "unavailable", reason: "timeout", hint: "no response in time — retry" },
  candidates: [],
  truncated: false,
};
