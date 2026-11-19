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
