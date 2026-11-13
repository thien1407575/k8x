/**
 * InspectorUsage (CS-17 Step B) — the "Usage" section of the pod Inspector:
 * current usage (metrics-server) next to request / limit and the separate
 * `% of request` / `% of limit` figures, per container + pod total
 * (UXR-30, DECISIONS #30 — every number carries source + sample time;
 * a missing number is `—` / "no request" / "no limit", never `0`).
 *
 * Contract (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" —
 * frozen; test `InspectorView.usage.test.tsx`):
 * - rendered by `InspectorView` inside the describe content, right AFTER the
 *   summary grid and BEFORE the first container card (so it mounts only once
 *   the first describe snapshot is shown — no usage call while the describe
 *   is pending / failed / the target is unsupported);
 * - root `<section data-testid="inspector-usage" aria-label="Usage">` with
 *   an `<h3>` heading `Usage`;
 * - mount → `loadUsage(clusterId, namespace, pod)` once; every change of
 *   `reloadToken` (InspectorView Refresh) → load again. NO automatic
 *   refresh (each load also GETs the pod — design.md Superseded S2);
 * - in-flight cap (same as InspectorEvents, CS-H1 §5): while a load is
 *   pending, Refresh starts no second call; repeated Refreshes coalesce into
 *   exactly ONE follow-up load after it settles. StrictMode-safe (CS-H1c
 *   L3): the unmount cleanup resets the in-flight bookkeeping;
 * - results of a superseded load or after unmount are dropped;
 * - `inspector-usage-loading` ("Loading usage…", `role="status"`) only while
 *   the FIRST load is pending; on reload the previous figures stay visible;
 * - rejection (`IpcError`) → `inspector-usage-error` (`role="alert"`,
 *   `⚠ <errorText(err)>`) + `inspector-usage-retry` ("Retry") → reloads the
 *   usage only. Never hides the describe content;
 * - `inspector-usage-source` = `sampleLabel(usage.sample, elapsedMs)`,
 *   `elapsedMs = Date.now() - receivedAt`; while an available sample is
 *   shown a `USAGE_AGE_TICK_MS` tick re-renders so the age stays true;
 * - sample unavailable → `inspector-usage-unavailable` (`role="status"`):
 *   `<reasonLabel(reason)> — <hint>`; the requests/limits rows still render;
 * - two tables: `inspector-usage-cpu` (heading `CPU`) and
 *   `inspector-usage-memory` (heading `Memory (working set)`), header cells
 *   `Container · Usage · Request · Limit · % req · % lim`; one row per
 *   container in wire order `inspector-usage-cpu-<name>` /
 *   `inspector-usage-memory-<name>` and a last row `inspector-usage-cpu-total`
 *   / `inspector-usage-memory-total`. Row cells, in order: label (`<name>`,
 *   `<name> (sidecar)` for role `sidecar`, `Pod total`), usage, request,
 *   limit (`formatCpuMillis` / `formatMemoryBytes` — `—` when null),
 *   `formatPercent(pctOfRequest, requests, "request")`,
 *   `formatPercent(pctOfLimit, limits, "limit")`;
 * - `usage.truncated` → `inspector-usage-truncated` (`role="status"`):
 *   `Showing <n> containers — the pod has more; the total covers these <n> only.`
 * - text nodes only (no raw HTML).
 */
import type { PodUsage } from "../../lib/api";

export type LoadUsage = (clusterId: string, namespace: string, pod: string) => Promise<PodUsage>;

/** Re-render period that keeps the sample age true while shown. */
export const USAGE_AGE_TICK_MS = 1000;

export type InspectorUsageProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadUsage: LoadUsage;
  /** Bumped by InspectorView Refresh → reload (0 on mount). */
  reloadToken: number;
};

export default function InspectorUsage(props: InspectorUsageProps) {
  void props;
  return null;
}
