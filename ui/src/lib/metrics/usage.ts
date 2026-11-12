/**
 * Pod resource usage display helpers (CS-17 — pure, no React, no Tauri).
 *
 * Contract (openspec/changes/cs-17-pod-metrics/design.md §TypeScript —
 * frozen; tests `usage.test.ts`). UXR-30 / DECISIONS #30 rules:
 * - a missing number is `—` (or "no request" / "no limit"), **never `0`**;
 * - every usage number carries its source label (`metrics-server`) and the
 *   sample age/window; memory is the **working set**;
 * - `% of request` and `% of limit` are separate figures computed in Rust.
 *
 * Formatting:
 * - `formatCpuMillis(m)`: `null`/negative/NaN → `—`; `< 1000` → `"<ceil(m)>m"`;
 *   else cores rounded to 2 decimals, trailing zeros trimmed (`1500` → `"1.5"`,
 *   `12000` → `"12"`, `2050` → `"2.05"`).
 * - `formatMemoryBytes(b)`: `null`/negative/NaN → `—`; `< 1 MiB` →
 *   `"<ceil(b/1024)>Ki"`; `< 1 GiB` → Mi rounded to 1 decimal, trimmed
 *   (`"128Mi"`, `"1.5Mi"`); else Gi rounded to 2 decimals, trimmed (`"1.25Gi"`).
 * - `formatPercent(pct, reference, kind)`: `reference === null` →
 *   `"no request"` / `"no limit"`; `pct === null` → `—`; else `"<pct>%"`.
 * - `reasonLabel(reason)`: fixed copy per `UnavailableReason` (table below in
 *   design.md); any other string → `"metrics unavailable"`.
 * - `sampleLabel(sample, elapsedMs)`: available →
 *   `"metrics-server · <w>s window · <age> ago"` (window segment omitted when
 *   `windowSecs === null`; age = `ageSecs + floor(elapsedMs / 1000)` shown as
 *   `<s>s` below 60, `<m>m` below 3600, else `<h>h`); unavailable →
 *   `"metrics-server · unavailable"`.
 * - `usageCell(summary, kind, state, elapsedMs)`: table cell `{ text, title }`
 *   — see design.md §usageCell.
 * - `usageKey(namespace, name)` = `"<namespace>/<name>"` (same as CS-08a
 *   `rowKey`); `indexUsage(list)` maps every item by that key.
 *
 * Refresh (`RefreshGate`): request/response polling guard — at most one
 * request in flight, automatic refresh no faster than
 * `USAGE_REFRESH_FLOOR_MS` (a smaller floor passed to the constructor is
 * clamped up), manual refresh no faster than `MANUAL_REFRESH_MIN_MS`, and
 * nothing after `dispose()` (unmount / disconnect / window close).
 */
import type {
  MetricsListState,
  MetricsSample_Serialize as MetricsSample,
  PodUsageList_Serialize as PodUsageList,
  PodUsageSummary_Serialize as PodUsageSummary,
  UnavailableReason,
} from "../bindings";

/** Source label of every usage number (UXR-30 #1). */
export const USAGE_SOURCE_LABEL = "metrics-server";
/** Placeholder for a missing number — never `0` (UXR-30 #5). */
export const NO_VALUE = "—";
/** metrics-server default resolution is 15 s — polling faster is useless load. */
export const USAGE_REFRESH_FLOOR_MS = 15_000;
/** Minimum gap between two manual refreshes (key repeat guard). */
export const MANUAL_REFRESH_MIN_MS = 1_000;

export type UsageKind = "cpu" | "memory";
export type ReferenceKind = "request" | "limit";
export type UsageCell = { text: string; title: string };

export function formatCpuMillis(millis: number | null): string {
  void millis;
  return "";
}

export function formatMemoryBytes(bytes: number | null): string {
  void bytes;
  return "";
}

export function formatPercent(pct: number | null, reference: number | null, kind: ReferenceKind): string {
  void pct;
  void reference;
  void kind;
  return "";
}

export function reasonLabel(reason: UnavailableReason | string): string {
  void reason;
  return "";
}

export function sampleLabel(sample: MetricsSample, elapsedMs: number): string {
  void sample;
  void elapsedMs;
  return "";
}

export function usageKey(namespace: string, name: string): string {
  void namespace;
  void name;
  return "";
}

export function indexUsage(list: PodUsageList): Map<string, PodUsageSummary> {
  void list;
  return new Map();
}

export function usageCell(
  summary: PodUsageSummary | undefined,
  kind: UsageKind,
  state: MetricsListState | null,
  elapsedMs: number,
): UsageCell {
  void summary;
  void kind;
  void state;
  void elapsedMs;
  return { text: "", title: "" };
}

export class RefreshGate {
  constructor(floorMs: number = USAGE_REFRESH_FLOOR_MS, now: () => number = Date.now) {
    void floorMs;
    void now;
  }

  /** `true` = caller may send one request now (and must call `finish()` after). */
  tryStart(manual = false): boolean {
    void manual;
    return false;
  }

  finish(): void {}

  dispose(): void {}

  get inFlight(): boolean {
    return false;
  }
}
