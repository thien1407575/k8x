/**
 * CS-24 24-2 — `ConfigMapSection`: the ConfigMap data section of the object
 * panel (ui-ux §2.1/§2.5; feature B1–B6, B30, B31; OQ-24-2/-12). Values are
 * shown after the backend sanitize (a ConfigMap is NOT a Secret — no mask,
 * no reveal); `binaryData` shows key + size only. DOM contract frozen by
 * `ConfigMapSection.test.tsx`:
 *
 * - root `configmap-section`; loading `configmap-section-loading` (aria-busy);
 *   `configmap-refresh`; empty "No data keys in this ConfigMap.";
 *   `configmap-section-truncated`; panel error `configmap-section-error`
 *   (+ `configmap-section-retry` for non-403/404);
 * - row `config-row-<key>`: key, `config-value` (a wrapped `<pre>`, TEXT node
 *   only), `config-truncated-badge` ONLY on a truncated entry, `config-copy`
 *   (per-value Copy, enabled without any reveal — B30);
 * - binary keys `config-binary-<key>`: key + "<n> bytes", no value, no Copy.
 *
 * Values > 2 KiB collapse with an "Expand value" toggle (B5). A target
 * switch renders loading IMMEDIATELY (never the old values); refreshToken /
 * Refresh reload; stale dims the data. Server error text is never echoed.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ConfigMapData, ResourceRef } from "../../../lib/bindings";
import { copyText } from "../../../lib/clipboard";
import type { CopyValue, LoadConfigMapData } from "../../../lib/configData/types";
import { panelErrorText } from "../../../lib/configData/errors";
import { displayText } from "../../../lib/inspect/inspect";
import Icon from "../../icons/Icon";

export type ConfigMapSectionProps = {
  clusterId: string;
  target: ResourceRef;
  loadData: LoadConfigMapData;
  copy?: CopyValue;
  /** Change = reload. */
  refreshToken?: number;
  /** true = connection stale/disconnected: data dimmed. */
  stale?: boolean;
  /** CS-34-1c (additive): inside an `InspectorSection` — no inner heading and
   *  no Refresh (the frame header Refresh is the only one; it bumps `refreshToken`). */
  embedded?: boolean;
};

/** Load state tagged with the target key (ObjectBody pattern). */
type DataState =
  | { key: string; phase: "loading" }
  | { key: string; phase: "error"; error: unknown }
  | { key: string; phase: "ok"; data: ConfigMapData };

const BTN_CLASS = "rounded border border-border bg-panel px-2 py-0.5 text-fg hover:text-accent aria-disabled:opacity-50";

/** Values above this many chars collapse behind "Expand value" (B5). */
const EXPAND_THRESHOLD = 2048;

/** One ConfigMap value: wrapped `<pre>`, TEXT node only (never HTML), with
 *  the 2 KiB expand toggle. Copy always copies the FULL stored value. */
function ConfigValue({ value }: { value: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = value.length > EXPAND_THRESHOLD;
  const shown = long && !expanded ? value.slice(0, EXPAND_THRESHOLD) : value;
  return (
    <>
      <pre
        data-testid="config-value"
        className="mono min-w-0 whitespace-pre-wrap break-all rounded border border-border bg-panel px-2 py-1 text-xs text-fg"
      >
        {shown}
      </pre>
      {long && (
        <button type="button" onClick={() => setExpanded((e) => !e)} className={`${BTN_CLASS} mt-1`}>
          {expanded ? "Collapse value" : "Expand value"}
        </button>
      )}
    </>
  );
}

export default function ConfigMapSection({
  clusterId,
  target,
  loadData,
  copy = copyText,
  refreshToken,
  stale,
  embedded,
}: ConfigMapSectionProps) {
  const { namespace, name } = target;
  const key = JSON.stringify([clusterId, target.group, target.version, target.resource, namespace ?? null, name]);
  const [state, setState] = useState<DataState>({ key, phase: "loading" });
  const [tick, setTick] = useState(0);
  const [copyStatus, setCopyStatus] = useState<Record<string, "Copied" | "Copy failed">>({});
  const loadRef = useRef(loadData);
  loadRef.current = loadData;
  const runRef = useRef(0);

  useEffect(() => {
    const run = ++runRef.current;
    setState({ key, phase: "loading" });
    setCopyStatus({});
    loadRef.current(clusterId, namespace ?? "", name).then(
      (data) => {
        if (runRef.current !== run) return;
        setState({ key, phase: "ok", data });
      },
      (err: unknown) => {
        if (runRef.current !== run) return;
        setState({ key, phase: "error", error: err });
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [clusterId, key, namespace, name, refreshToken, tick]);

  // Retarget renders loading IMMEDIATELY (before the effect runs).
  const current: DataState = state.key === key ? state : { key, phase: "loading" };
  const loading = current.phase === "loading";

  const onCopy = (k: string, value: string): void => {
    copy(value).then(
      () => setCopyStatus((s) => ({ ...s, [k]: "Copied" })),
      () => setCopyStatus((s) => ({ ...s, [k]: "Copy failed" })),
    );
  };

  let body: ReactNode;
  if (loading) {
    body = (
      <div data-testid="configmap-section-loading" aria-busy="true" className="flex flex-col gap-2 py-2">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
        ))}
      </div>
    );
  } else if (current.phase === "error") {
    const pe = panelErrorText(current.error, "ConfigMap");
    body = (
      <div data-testid="configmap-section-error" role="alert" className="rounded border border-err/40 bg-err/10 px-3 py-2">
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          {pe.text}
        </p>
        {!pe.fatal && (
          <div className="mt-2 flex justify-end">
            <button type="button" data-testid="configmap-section-retry" onClick={() => setTick((t) => t + 1)} className={BTN_CLASS}>
              Retry
            </button>
          </div>
        )}
      </div>
    );
  } else {
    const data = current.data;
    body = (
      <>
        {data.truncated && (
          <p data-testid="configmap-section-truncated" role="status" className="py-1 text-warn">
            Data truncated — some entries were cut to fit the display bounds.
          </p>
        )}
        {data.entries.length === 0 && <p className="py-1 text-muted">No data keys in this ConfigMap.</p>}
        {data.entries.map((e) => (
          <div key={e.key} data-testid={`config-row-${e.key}`} className="border-b border-border py-1.5 last:border-b-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono min-w-0 truncate text-fg" title={e.key}>
                {displayText(e.key)}
              </span>
              {e.truncated && (
                <span
                  data-testid="config-truncated-badge"
                  className="inline-flex items-center gap-1 rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-warn"
                >
                  <Icon name="warning" className="shrink-0" />
                  truncated
                </span>
              )}
              <button
                type="button"
                data-testid="config-copy"
                aria-label={`Copy ${e.key}`}
                onClick={() => onCopy(e.key, e.value)}
                className={BTN_CLASS}
              >
                Copy
              </button>
              {copyStatus[e.key] !== undefined && (
                <span role="status" className={copyStatus[e.key] === "Copied" ? "text-ok" : "text-err"}>
                  {copyStatus[e.key]}
                </span>
              )}
            </div>
            <ConfigValue value={e.value} />
          </div>
        ))}
        {data.binary.length > 0 && (
          <div className="pt-1.5">
            <h4 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Binary data</h4>
            {data.binary.map((b) => (
              <div key={b.key} data-testid={`config-binary-${b.key}`} className="flex flex-wrap items-center gap-2 py-0.5">
                <span className="mono min-w-0 truncate text-fg" title={b.key}>
                  {displayText(b.key)}
                </span>
                <span className="mono shrink-0 tabular-nums text-muted">{b.byteLen} bytes</span>
                <span className="text-muted">(binary — not shown)</span>
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <section
      data-testid="configmap-section"
      aria-label="ConfigMap data"
      className={`text-xs ${embedded === true ? "" : "border-b border-border px-3 py-2"} ${stale === true ? "opacity-60" : ""}`}
    >
      {embedded !== true && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Data</h3>
          <button
            type="button"
            data-testid="configmap-refresh"
            aria-disabled={loading ? true : undefined}
            onClick={() => {
              if (!loading) setTick((t) => t + 1);
            }}
            className={BTN_CLASS}
          >
            Refresh
          </button>
        </div>
      )}
      {stale === true && <p className="pb-1 text-muted">stale — data may be out of date.</p>}
      {body}
    </section>
  );
}