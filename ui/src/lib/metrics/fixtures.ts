/**
 * Mock-mode fixtures for pod usage (CS-17). Kept out of `mock-data.ts` on
 * purpose (CS-08a edits that file in parallel). Shapes come from the
 * generated bindings; no real cluster data. Pods match `MOCK_PODS`.
 */
import type { PodUsage_Serialize, UsageFigures_Serialize } from "../bindings";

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
