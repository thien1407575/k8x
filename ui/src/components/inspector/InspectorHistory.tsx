/**
 * InspectorHistory (CS-32 slice 32-3) — the "History" section of the pod
 * Inspector (Prometheus history + CPU throttling), mounted by `InspectorView`
 * directly below `InspectorUsage` for pods only.
 *
 * Contract — tests `InspectorHistory.test.tsx`, `InspectorView.history.test.tsx`
 * and openspec/changes/cs-32-metrics/ui-ux.md §4-§7. InspectorView passes
 * `containers` from the describe snapshot (`cpuLimitMillis(c.resources.limits)`),
 * `reloadToken = loadTick`; the loaders default to `prometheusDiscover` /
 * `podHistory` of `lib/api`.
 *
 * Untrusted content: only container names and numbers come from the server
 * (rendered as React text); hints are static strings; IPC / server error text
 * never reaches the DOM. The target lives in memory only (`promTarget.ts`).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { prometheusDiscover, type PromDiscovery, type PromHistory } from "../../lib/api";
import { copyText } from "../../lib/clipboard";
import type { HistoryMetric, HistoryWindow } from "../../lib/bindings";
import {
  discoveryBanner,
  formatValue,
  HISTORY_METRICS,
  HISTORY_REFRESH_FLOOR_MS,
  HISTORY_WINDOWS,
  historyBanner,
  latestValue,
  metricLabel,
  sourceLabel,
  throttleApplicable,
} from "../../lib/metrics/history";
import { getTarget, parseTargetInput, setTarget } from "../../lib/metrics/promTarget";
import { useHistory, type LoadHistory } from "../../lib/metrics/useHistory";
import HistoryChart from "../metrics/HistoryChart";
import Icon from "../icons/Icon";
import IconButton from "../icons/IconButton";

export type LoadDiscover = (clusterId: string) => Promise<PromDiscovery>;

export type InspectorHistoryProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  /** Per container CPU limit in millicores (`null` = no limit). */
  containers: ReadonlyArray<{ name: string; cpuLimitMillis: number | null }>;
  /** Bumped by the InspectorView Refresh -> manual history refresh. */
  reloadToken: number;
  loadDiscover?: LoadDiscover;
  loadHistory?: LoadHistory;
  /** Clipboard writer; default `copyText` of `lib/clipboard`. */
  copy?: (text: string) => Promise<void>;
  /** CS-34-1b (additive): the heading is the surrounding `InspectorSection`'s, so the inner h3 is omitted. */
  embedded?: boolean;
};

/** No spinner / skeleton flash for fast loads (ui-ux §4). */
const SLOW_MS = 200;
const RETRY_FLOOR_MS = 1_000;
const DISCOVERY_FAILED = "— Discovery failed · check the cluster connection and retry.";

const METRIC_NAMES: Record<HistoryMetric, string> = {
  cpuUsage: "CPU usage",
  memoryWorkingSet: "Memory working set",
  cpuThrottling: "CPU throttling",
};

const BTN = "rounded border border-border bg-panel px-2 py-0.5 text-fg hover:text-accent disabled:opacity-50";
const CHIP_ON = "border-accent text-accent";
const CHIP_OFF = "border-border text-muted hover:text-fg";

/** True once `ms` have passed since `active` last became true for this `resetKey`. */
function useSlow(active: boolean, ms: number, resetKey: unknown): boolean {
  const [firedFor, setFiredFor] = useState<unknown>(null);
  useEffect(() => {
    if (!active) return undefined;
    const t = window.setTimeout(() => setFiredFor(resetKey), ms);
    return () => window.clearTimeout(t);
  }, [active, ms, resetKey]);
  return active && firedFor === resetKey;
}

function arrowTarget(e: KeyboardEvent, i: number, n: number): number | null {
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
      return (i + 1) % n;
    case "ArrowLeft":
    case "ArrowUp":
      return (i + n - 1) % n;
    case "Home":
      return 0;
    case "End":
      return n - 1;
    default:
      return null;
  }
}

type DiscState = { seq: number; phase: "idle" | "loading" | "done"; result: PromDiscovery | "failed" | null };
const DISC_IDLE: DiscState = { seq: 0, phase: "idle", result: null };

function timeRange(h: PromHistory): { start: number; end: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const s of h.series) {
    for (const p of s.points) {
      const t = p.t;
      if (t === null) continue;
      if (t < min) min = t;
      if (t > max) max = t;
    }
  }
  const start = h.start ?? (Number.isFinite(min) ? min : 0);
  const end = h.end ?? (Number.isFinite(max) ? max : 0);
  return { start, end };
}

function InspectorHistoryInner({
  clusterId,
  namespace,
  pod,
  containers,
  reloadToken,
  loadDiscover = prometheusDiscover,
  loadHistory,
  copy = copyText,
  embedded,
}: InspectorHistoryProps) {
  const [, rerender] = useState(0);
  const target = getTarget(clusterId);
  const [changing, setChanging] = useState(false);
  const [windowSel, setWindowSel] = useState<HistoryWindow>("1h");
  const [metric, setMetric] = useState<HistoryMetric>("cpuUsage");
  const [manualTick, setManualTick] = useState(0);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [disc, setDisc] = useState<DiscState>(DISC_IDLE);
  const [copyStatus, setCopyStatus] = useState("");

  const discEpoch = useRef(0);
  const windowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const metricRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discEpoch.current++;
    };
  }, []);

  const limited = containers.filter((c) => throttleApplicable(c.cpuLimitMillis));
  const unlimited = containers.filter((c) => !throttleApplicable(c.cpuLimitMillis));
  const throttleNone = metric === "cpuThrottling" && limited.length === 0;

  const args =
    target !== null && !throttleNone
      ? { clusterId, target, request: { selector: { namespace, pods: [pod] }, metric, window: windowSel } }
      : null;
  const view = useHistory(args, reloadToken + manualTick, loadHistory);
  const history = view.history;

  // Manual-refresh cool-down (display only; the hook enforces the floor).
  const floor = history !== null && history.state.state === "available" ? HISTORY_REFRESH_FLOOR_MS : RETRY_FLOOR_MS;
  const [, setCoolTick] = useState(0);
  useEffect(() => {
    if (view.startedAt === null) return undefined;
    const remaining = view.startedAt + floor - Date.now();
    if (remaining <= 0) return undefined;
    const t = window.setTimeout(() => setCoolTick((n) => n + 1), remaining);
    return () => window.clearTimeout(t);
  }, [view.startedAt, floor]);
  const cooling = view.startedAt !== null && Date.now() - view.startedAt < floor;
  const refreshDisabled = view.loading || cooling;

  const slowLoading = useSlow(view.loading && history === null, SLOW_MS, view.startedAt);
  const slowDiscovery = useSlow(disc.phase === "loading", SLOW_MS, disc.seq);

  const choose = (spec: string) => {
    if (!setTarget(clusterId, spec)) return;
    discEpoch.current++;
    setChanging(false);
    setDisc(DISC_IDLE);
    setInput("");
    setInputError(null);
    setCopyStatus("");
    rerender((n) => n + 1);
  };

  const submitTarget = () => {
    const parsed = parseTargetInput(input);
    if (!parsed.ok) {
      setInputError(parsed.error);
      return;
    }
    choose(parsed.spec);
  };

  const findPrometheus = () => {
    if (disc.phase === "loading") return;
    const epoch = ++discEpoch.current;
    setDisc({ seq: epoch, phase: "loading", result: null });
    let pending: Promise<PromDiscovery>;
    try {
      pending = loadDiscover(clusterId);
    } catch {
      pending = Promise.reject(new Error("discovery failed"));
    }
    pending.then(
      (result) => {
        if (discEpoch.current === epoch) setDisc({ seq: epoch, phase: "done", result });
      },
      () => {
        if (discEpoch.current === epoch) setDisc({ seq: epoch, phase: "done", result: "failed" });
      },
    );
  };

  const copyQuery = (text: string) => {
    let pending: Promise<void>;
    try {
      pending = copy(text);
    } catch {
      pending = Promise.reject(new Error("copy failed"));
    }
    pending.then(
      () => {
        if (mountedRef.current) setCopyStatus("Copied");
      },
      () => {
        if (mountedRef.current) setCopyStatus("Copy failed");
      },
    );
  };

  const picker = target === null || changing;

  let discovery: ReactNode = null;
  if (disc.phase === "loading" && slowDiscovery) {
    discovery = (
      <div data-testid="history-discover-skeleton" className="mt-1 flex flex-col gap-1">
        {[0, 1, 2].map((i) => (
          <div key={i} role="presentation" className="h-5 rounded bg-panel2" />
        ))}
      </div>
    );
  } else if (disc.phase === "done" && disc.result !== null) {
    if (disc.result === "failed") {
      discovery = (
        <p data-testid="history-discover-unavailable" role="status" className="mt-1 text-muted">
          {DISCOVERY_FAILED}
        </p>
      );
    } else {
      const banner = discoveryBanner(disc.result.state);
      if (banner !== null) {
        discovery = (
          <p data-testid="history-discover-unavailable" role="status" className="mt-1 text-muted">
            — {banner.title} · {banner.hint}
          </p>
        );
      } else if (disc.result.candidates.length === 0) {
        discovery = (
          <p data-testid="history-discover-empty" role="status" className="mt-1 text-muted">
            No Prometheus found by label — enter namespace/service:port.
          </p>
        );
      } else {
        discovery = (
          <>
            <ul data-testid="history-discover-list" className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
              {disc.result.candidates.map((c, i) => {
                const spec = `${c.target.namespace}/${c.target.service}:${c.target.port}`;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      data-testid={`history-candidate-${i}`}
                      onClick={() => choose(spec)}
                      className={`mono w-full text-left ${BTN}`}
                    >
                      {spec}
                    </button>
                  </li>
                );
              })}
            </ul>
            {disc.result.truncated && (
              <p role="status" className="mt-1 text-warn">
                More Services matched than are listed — enter namespace/service:port if yours is missing.
              </p>
            )}
          </>
        );
      }
    }
  }

  const pickerView = picker ? (
    <div data-testid="history-picker" className="mt-1 flex flex-col gap-1.5">
      {target === null && (
        <p data-testid="history-no-target" className="text-muted">
          No Prometheus selected.
        </p>
      )}
      <div>
        <button
          type="button"
          data-testid="history-find"
          disabled={disc.phase === "loading"}
          aria-busy={disc.phase === "loading"}
          onClick={findPrometheus}
          className={BTN}
        >
          Find Prometheus
        </button>
      </div>
      {discovery}
      <div className="flex items-center gap-1.5">
        <input
          data-testid="history-target-input"
          type="text"
          value={input}
          placeholder="namespace/service:port"
          aria-label="Prometheus target (namespace/service:port)"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setInput(e.target.value);
            setInputError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submitTarget();
            } else if (e.key === "Escape" && target !== null) {
              e.preventDefault();
              discEpoch.current++;
              setChanging(false);
              setDisc(DISC_IDLE);
              setInputError(null);
            }
          }}
          className="mono min-w-0 flex-1 rounded border border-border bg-bg2 px-2 py-0.5 text-fg"
        />
        <button type="button" data-testid="history-target-use" onClick={submitTarget} className={BTN}>
          Use
        </button>
      </div>
      {inputError !== null && (
        <p data-testid="history-target-error" role="alert" className="text-err">
          {inputError}
        </p>
      )}
    </div>
  ) : null;

  let body: ReactNode = null;
  if (target !== null) {
    let content: ReactNode = null;
    if (throttleNone) {
      content = (
        <p data-testid="history-throttle-none" role="status" className="mt-1 text-muted">
          No container has a CPU limit — throttling does not apply.
        </p>
      );
    } else if (history === null) {
      if (slowLoading) {
        content = (
          <div
            data-testid="history-loading"
            role="status"
            className="mt-1 flex h-40 items-center justify-center rounded border border-border bg-panel2/40 text-muted"
          >
            Loading history…
          </div>
        );
      }
    } else {
      const banner = historyBanner(history.state);
      if (banner !== null) {
        content = (
          <div
            data-testid="history-banner"
            role={banner.kind === "error" ? "alert" : "status"}
            className={`mt-1 rounded border px-3 py-2 ${banner.kind === "error" ? "border-err/40 bg-err/10" : "border-border bg-panel2/40"}`}
          >
            <p className={`font-medium ${banner.kind === "error" ? "text-err" : "text-fg"}`}>— {banner.title}</p>
            <p className="mt-0.5 text-muted">{banner.hint}</p>
            {banner.kind === "error" && (
              <div className="mt-2 flex justify-end">
                <button type="button" data-testid="history-retry" onClick={() => setManualTick((n) => n + 1)} className={BTN}>
                  Retry
                </button>
              </div>
            )}
          </div>
        );
      } else {
        const names = new Set(limited.map((c) => c.name));
        const series = metric === "cpuThrottling" ? history.series.filter((s) => names.has(s.container)) : history.series;
        const { start, end } = timeRange(history);
        const label = `${METRIC_NAMES[history.metric]} of ${pod}, ${history.window},${series.length} ${series.length === 1 ? "container" : "containers"}`;
        const latest = series.map((s) => `${s.container} ${formatValue(history.metric, latestValue(s.points))}`).join(" · ");
        content = (
          <>
            <div className="mt-1">
              <HistoryChart series={series} start={start} end={end} metric={history.metric} label={label} />
            </div>
            <p data-testid="history-caption" className="mt-1 text-muted">
              {sourceLabel(history)}
              {latest !== "" ? ` · latest ${latest}` : ""}
            </p>
            {history.truncated && (
              <p data-testid="history-truncated" role="status" className="mt-1 text-warn">
                Showing the first 8 containers · series shortened to 1500 points
              </p>
            )}
            {history.promql !== "" && (
              <div className="mt-1 flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <IconButton
                    icon="copy"
                    label="Copy PromQL"
                    data-testid="history-copy-promql"
                    onClick={() => copyQuery(history.promql)}
                  />
                  <span data-testid="history-copy-status" role="status" className="text-muted">
                    {copyStatus}
                  </span>
                </div>
                <details>
                  <summary className="cursor-pointer text-muted">show query</summary>
                  <code data-testid="history-promql" className="mono mt-1 block [overflow-wrap:anywhere] text-fg">
                    {history.promql}
                  </code>
                </details>
              </div>
            )}
          </>
        );
      }
    }

    body = (
      <>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="text-muted">Source</span>
          <span data-testid="history-target" className="mono">
            prometheus · {target}
          </span>
          <button type="button" data-testid="history-change-target" onClick={() => setChanging(true)} className={BTN}>
            Change
          </button>
        </div>
        {pickerView}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div role="radiogroup" aria-label="Window" data-testid="history-windows" className="flex gap-1">
            {HISTORY_WINDOWS.map((w, i) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={windowSel === w}
                tabIndex={windowSel === w ? 0 : -1}
                ref={(el) => {
                  windowRefs.current[i] = el;
                }}
                onClick={() => setWindowSel(w)}
                onKeyDown={(e) => {
                  const j = arrowTarget(e, i, HISTORY_WINDOWS.length);
                  if (j === null) return;
                  e.preventDefault();
                  setWindowSel(HISTORY_WINDOWS[j]);
                  windowRefs.current[j]?.focus();
                }}
                className={`rounded border px-2 py-0.5 ${windowSel === w ? CHIP_ON : CHIP_OFF}`}
              >
                {w}
              </button>
            ))}
          </div>
          <div role="tablist" aria-label="Metric" data-testid="history-metrics" className="flex gap-1">
            {HISTORY_METRICS.map((m, i) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={metric === m}
                tabIndex={metric === m ? 0 : -1}
                ref={(el) => {
                  metricRefs.current[i] = el;
                }}
                onClick={() => setMetric(m)}
                onKeyDown={(e) => {
                  const j = arrowTarget(e, i, HISTORY_METRICS.length);
                  if (j === null) return;
                  e.preventDefault();
                  setMetric(HISTORY_METRICS[j]);
                  metricRefs.current[j]?.focus();
                }}
                className={`rounded border px-2 py-0.5 ${metric === m ? CHIP_ON : CHIP_OFF}`}
              >
                {metricLabel(m)}
              </button>
            ))}
          </div>
        </div>
        {content}
        {metric === "cpuThrottling" && !throttleNone && unlimited.length > 0 && (
          <ul className="m-0 mt-1 list-none p-0 text-muted">
            {unlimited.map((c, i) => (
              <li key={i} data-testid={`history-throttle-nolimit-${c.name}`}>
                {c.name}: no CPU limit — n/a
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <section data-testid="inspector-history" aria-label="History">
      <div className="flex items-center justify-between gap-2">
        {embedded === true ? <span /> : <h3 className="font-medium text-muted">History</h3>}
        {target !== null && !throttleNone && (
          <button
            type="button"
            data-testid="history-refresh"
            aria-label="Refresh history"
            disabled={refreshDisabled}
            title={cooling ? "Refreshes at most every 15 s" : "Refresh history"}
            onClick={() => setManualTick((n) => n + 1)}
            className={BTN}
          >
            <Icon name="refresh" />
          </button>
        )}
      </div>
      {target === null ? pickerView : body}
    </section>
  );
}

/** Remount per cluster / pod so a context switch starts from a clean state. */
export default function InspectorHistory(props: InspectorHistoryProps) {
  return <InspectorHistoryInner key={`${props.clusterId}/${props.namespace}/${props.pod}`} {...props} />;
}
