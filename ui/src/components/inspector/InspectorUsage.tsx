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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PodUsage, UsageFigures } from "../../lib/api";
import { displayText } from "../../lib/inspect/inspect";
import {
  formatCpuMillis,
  formatMemoryBytes,
  formatPercent,
  reasonLabel,
  sampleLabel,
  type UsageKind,
} from "../../lib/metrics/usage";
import { errorText, type SectionControl } from "./InspectorView";
import InspectorSection from "./frame/InspectorSection";
import Icon from "../icons/Icon";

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
  /** CS-34-1b (additive): render inside a collapsible `InspectorSection`. Absent = today's DOM. */
  section?: SectionControl;
};

/** The five figure cells of one row (usage · request · limit · % req · % lim). */
function figureCells(figures: UsageFigures, kind: UsageKind): string[] {
  const amount = (a: UsageFigures["usage"]) => (kind === "cpu" ? a.cpuMillis : a.memoryBytes);
  const pct = (p: UsageFigures["pctOfRequest"]) => (kind === "cpu" ? p.cpu : p.memory);
  const fmt = kind === "cpu" ? formatCpuMillis : formatMemoryBytes;
  return [
    fmt(amount(figures.usage)),
    fmt(amount(figures.requests)),
    fmt(amount(figures.limits)),
    formatPercent(pct(figures.pctOfRequest), amount(figures.requests), "request"),
    formatPercent(pct(figures.pctOfLimit), amount(figures.limits), "limit"),
  ];
}

/** One of the two tables: containers in wire order + the pod total last. */
function UsageTable({ kind, usage }: { kind: UsageKind; usage: PodUsage }) {
  const rows = [
    ...usage.containers.map((c) => ({
      key: c.name,
      label: c.role === "sidecar" ? `${c.name} (sidecar)` : c.name,
      figures: c.figures,
    })),
    { key: "total", label: "Pod total", figures: usage.total },
  ];
  return (
    <table
      data-testid={kind === "cpu" ? "inspector-usage-cpu" : "inspector-usage-memory"}
      className="w-full border-collapse text-xs"
    >
      <caption className="text-left font-medium text-muted">
        {kind === "cpu" ? "CPU" : "Memory (working set)"}
      </caption>
      <thead>
        <tr className="border-b border-border text-left text-muted">
          {["Container", "Usage", "Request", "Limit", "% req", "% lim"].map((h) => (
            <th key={h} scope="col" className="px-2 py-1 font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} data-testid={`inspector-usage-${kind}-${r.key}`} className="border-b border-border/40">
            <td className="px-2 py-1">{displayText(r.label)}</td>
            {figureCells(r.figures, kind).map((text, i) => (
              <td key={i} className="mono px-2 py-1 text-muted">
                {text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The body (fetching + tables). With `section` it is the child of an
 * `InspectorSection`, so it mounts — and fetches — only while the section is
 * open (CS-34-1b: a closed section renders nothing).
 */
function UsageBody({ clusterId, namespace, pod, loadUsage, reloadToken }: InspectorUsageProps) {
  const [data, setData] = useState<PodUsage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [receivedAt, setReceivedAt] = useState<number | null>(null);
  // Display-only tick: re-renders so the sample age stays true (no reload).
  const [, bumpAge] = useState(0);

  // Per-run request id: a superseded load or an unmounted section drops its
  // result (no state update after unmount / after a newer load).
  const reqRef = useRef(0);
  // In-flight cap (CS-H1 design §5, same as InspectorEvents): while a load is
  // pending, Refresh clicks coalesce into exactly ONE follow-up load.
  const inFlightRef = useRef(false);
  const pendingReloadRef = useRef(false);
  // Latest `load` for the coalesced follow-up (started from a promise handler).
  const loadRef = useRef<() => void>(() => {});
  const prevLoadRef = useRef<(() => void) | null>(null);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    inFlightRef.current = true;
    pendingReloadRef.current = false;
    setError(null);
    const settled = () => {
      inFlightRef.current = false;
      if (pendingReloadRef.current) {
        pendingReloadRef.current = false;
        loadRef.current();
      }
    };
    loadUsage(clusterId, namespace, pod).then(
      (r) => {
        if (reqRef.current !== req) return;
        setData(r);
        setReceivedAt(Date.now());
        settled();
      },
      (err: unknown) => {
        if (reqRef.current !== req) return;
        setError(err);
        settled();
      },
    );
  }, [clusterId, namespace, pod, loadUsage]);

  // Layout effects (not passive) — same reasoning as InspectorEvents: the
  // load starts in the SAME commit that first renders the loading line.
  useLayoutEffect(() => {
    loadRef.current = load;
  }, [load]);

  // Mount → ONE load; every reloadToken change (Refresh) → load again — but
  // while a load is pending the reloads coalesce into one follow-up (CS-H1).
  // A new target/loader supersedes any pending load and starts fresh. On a
  // reload the previous figures stay visible (only the FIRST load shows the
  // loading line). NO automatic refresh (design.md Superseded S2).
  useLayoutEffect(() => {
    if (prevLoadRef.current !== load) {
      prevLoadRef.current = load;
      reqRef.current++;
      load();
    } else if (inFlightRef.current) {
      pendingReloadRef.current = true;
    } else {
      load();
    }
  }, [load, reloadToken]);

  // Unmount: drop any in-flight result AND reset the in-flight bookkeeping
  // (CS-H1c L3) so React StrictMode's dev double-mount starts a fresh load
  // instead of queueing behind the discarded first one.
  useLayoutEffect(() => {
    return () => {
      reqRef.current++;
      inFlightRef.current = false;
      pendingReloadRef.current = false;
      prevLoadRef.current = null;
    };
  }, []);

  // Age tick (DECISIONS #30): only while an AVAILABLE sample is shown; it
  // re-renders the source line, never reloads.
  const sampleAvailable = data !== null && data.sample.state === "available";
  useEffect(() => {
    if (!sampleAvailable) return;
    const tick = window.setInterval(() => bumpAge((t) => t + 1), USAGE_AGE_TICK_MS);
    return () => window.clearInterval(tick);
  }, [sampleAvailable]);

  let body: ReactNode;
  if (error !== null) {
    body = (
      <div
        data-testid="inspector-usage-error"
        role="alert"
        className="mt-1 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs"
      >
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          {displayText(errorText(error))}
        </p>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="inspector-usage-retry"
            onClick={load}
            className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else if (data === null) {
    body = (
      <p data-testid="inspector-usage-loading" role="status" className="mt-1 text-muted">
        Loading usage…
      </p>
    );
  } else {
    body = (
      <>
        <p data-testid="inspector-usage-source" className="mt-1 text-muted">
          {sampleLabel(data.sample, receivedAt === null ? 0 : Date.now() - receivedAt)}
        </p>
        {data.sample.state === "unavailable" && (
          <p data-testid="inspector-usage-unavailable" role="status" className="mt-1 text-muted">
            {reasonLabel(data.sample.reason)} — {data.sample.hint}
          </p>
        )}
        <div className="mt-1.5 flex flex-col gap-2">
          <UsageTable kind="cpu" usage={data} />
          <UsageTable kind="memory" usage={data} />
        </div>
        {data.truncated && (
          <p data-testid="inspector-usage-truncated" role="status" className="mt-1.5 text-warn">
            Showing {data.containers.length} containers — the pod has more; the total covers these{" "}
            {data.containers.length} only.
          </p>
        )}
      </>
    );
  }

  return <>{body}</>;
}

export default function InspectorUsage({ section, ...props }: InspectorUsageProps) {
  if (section === undefined) {
    return (
      <section data-testid="inspector-usage" aria-label="Usage">
        <h3 className="font-medium text-muted">Usage</h3>
        <UsageBody {...props} />
      </section>
    );
  }
  return (
    <section data-testid="inspector-usage" aria-label="Usage">
      <InspectorSection id="usage" title="Usage" open={section.open} onToggle={section.onToggle}>
        <UsageBody {...props} />
      </InspectorSection>
    </section>
  );
}
