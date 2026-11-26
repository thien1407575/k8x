/**
 * InspectorPodSpec (CS-08b-2) — the "Pod spec" section of the pod Inspector:
 * volumes, per-container mounts + probes, tolerations, nodeSelector and an
 * affinity summary (kubectl describe "Volumes", "Mounts", "Liveness/
 * Readiness/Startup", "Tolerations", "Node-Selectors").
 *
 * Contract (openspec/changes/cs-08b-2-pod-spec/design.md §InspectorPodSpec —
 * frozen testids/copy, tests `InspectorView.podSpec.test.tsx`,
 * `InspectorPodSpec.loading.test.tsx`):
 * - rendered by `InspectorView` inside the describe content (mounts only once
 *   the first describe snapshot is shown — no call while the describe is
 *   pending/failed or for an unsupported target);
 * - root `<section data-testid="inspector-podspec" aria-label="Pod spec">`
 *   with ONE heading `Pod spec`;
 * - loading lifecycle = `InspectorEvents` exactly (mount → ONE
 *   `loadPodSpec(clusterId, namespace, pod)`; `reloadToken` change → reload;
 *   superseded/unmounted results dropped; in-flight cap: Refresh while
 *   pending → ONE coalesced follow-up; StrictMode-safe cleanup reset);
 * - `inspector-podspec-loading` ("Loading pod spec…") only while the FIRST
 *   load is pending; on reload the previous content stays visible;
 * - error → `inspector-podspec-error` (role alert; `errorText` of
 *   InspectorView) + `inspector-podspec-retry` ("Retry") → reloads the pod
 *   spec only; never hides the describe content;
 * - `hasPodSpecDetails(data) === false` → `inspector-podspec-empty`:
 *   "No volumes, probes or scheduling constraints."
 * - volumes `<ul data-testid="inspector-volumes">` (only when non-empty), one
 *   `<li data-testid="inspector-volume-<index>">` per volume in wire order:
 *   `⟨name⟩: <volumeSourceText>`; a hostPath volume (`isHostPathVolume`)
 *   also shows `⚠` (aria-hidden) + warn tone — never colour alone (D3);
 * - per container that has mounts or a probe (wire order):
 *   `<div data-testid="inspector-podspec-container-<name>">` with the name
 *   (+ ` (init)` / ` (ephemeral)`), mounts
 *   `<ul data-testid="inspector-mounts-<name>">` (`<li>` = `mountText`,
 *   only when non-empty), and one line per present probe
 *   `inspector-probe-<name>-liveness|readiness|startup` =
 *   `Liveness: ` / `Readiness: ` / `Startup: ` + `probeText`;
 * - `<ul data-testid="inspector-tolerations">` (`tolerationText`) and
 *   `<ul data-testid="inspector-node-selector">` (`nodeSelectorText`), each
 *   only when non-empty; `inspector-affinity` = `Affinity: ` +
 *   `affinityText` only when `affinity !== null`;
 * - `inspector-podspec-truncated` only when `truncated`:
 *   "Pod spec truncated — some entries were cut to fit the inspector bounds."
 * - text nodes only (no raw HTML).
 */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PodSpecDescribe } from "../../lib/api";
import { displayText } from "../../lib/inspect/inspect";
import {
  affinityText,
  hasPodSpecDetails,
  isHostPathVolume,
  mountText,
  nodeSelectorText,
  probeText,
  tolerationText,
  volumeSourceText,
} from "../../lib/inspect/podSpec";
import { errorText, type SectionControl } from "./InspectorView";
import InspectorSection from "./frame/InspectorSection";
import Icon from "../icons/Icon";

export type LoadPodSpec = (clusterId: string, namespace: string, pod: string) => Promise<PodSpecDescribe>;

export type InspectorPodSpecProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadPodSpec: LoadPodSpec;
  /** Bumped by InspectorView Refresh → reload (0 on mount). */
  reloadToken: number;
  /** CS-34-1b (additive): render inside a collapsible `InspectorSection`. Absent = today's DOM. */
  section?: SectionControl;
};

/** Body (fetching + content); under a `section` it mounts, and fetches, only while open. */
function PodSpecBody({ clusterId, namespace, pod, loadPodSpec, reloadToken }: InspectorPodSpecProps) {
  const [data, setData] = useState<PodSpecDescribe | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Per-run request id: a superseded load or an unmounted section drops its
  // result (no state update after unmount / after a newer load).
  const reqRef = useRef(0);
  // In-flight cap (CS-H1 design §5): while a load is pending, Refresh clicks
  // coalesce into exactly ONE follow-up load after it settles.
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
    loadPodSpec(clusterId, namespace, pod).then(
      (r) => {
        if (reqRef.current !== req) return;
        setData(r);
        settled();
      },
      (err: unknown) => {
        if (reqRef.current !== req) return;
        setError(err);
        settled();
      },
    );
  }, [clusterId, namespace, pod, loadPodSpec]);

  // Layout effects (not passive): the load must start in the SAME commit that
  // first renders the loading line — a passive effect can lag behind the DOM
  // mutation under load, which would let an observer see "loading" before the
  // request exists. No visual difference; cleanup stays synchronous on unmount.
  useLayoutEffect(() => {
    loadRef.current = load;
  }, [load]);

  // Mount → ONE load; every reloadToken change (Refresh) → load again — but
  // while a load is pending the reloads coalesce into one follow-up (CS-H1).
  // A new target/loader supersedes any pending load and starts fresh. On a
  // reload the previous content stays visible (only the FIRST load shows the
  // loading line).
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

  // Unmount: drop any in-flight result (no state update after unmount) AND
  // reset the in-flight bookkeeping (CS-H1c L3). React StrictMode (dev) runs
  // this cleanup and then re-runs the effects on the SAME fiber: without the
  // reset the re-run sees the discarded mount load as "still pending", only
  // queues a reload, and the section stays on "Loading pod spec…" forever.
  // With the reset the re-mount starts a fresh load; the discarded result
  // still never touches state or the bookkeeping (its req id no longer
  // matches, so its handlers return before `settled`).
  useLayoutEffect(() => {
    return () => {
      reqRef.current++;
      inFlightRef.current = false;
      pendingReloadRef.current = false;
      prevLoadRef.current = null;
    };
  }, []);

  let body: ReactNode;
  if (error !== null) {
    body = (
      <div
        data-testid="inspector-podspec-error"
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
            data-testid="inspector-podspec-retry"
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
      <p data-testid="inspector-podspec-loading" role="status" className="mt-1 text-muted">
        Loading pod spec…
      </p>
    );
  } else if (!hasPodSpecDetails(data)) {
    body = (
      <p data-testid="inspector-podspec-empty" className="mt-1 text-muted">
        No volumes, probes or scheduling constraints.
      </p>
    );
  } else {
    body = (
      <>
        {data.volumes.length > 0 && (
          <div className="mt-1">
            <span className="text-muted">Volumes</span>
            <ul data-testid="inspector-volumes" className="mt-0.5 flex flex-col gap-0.5">
              {data.volumes.map((v, i) => {
                const hostPath = isHostPathVolume(v);
                return (
                  <li
                    key={`${v.name}-${i}`}
                    data-testid={`inspector-volume-${i}`}
                    className={`mono flex items-start gap-1 [overflow-wrap:anywhere] ${hostPath ? "text-warn" : ""}`}
                  >
                    {/* hostPath = icon + text + warn tone, never colour alone (D3). */}
                    {hostPath && <Icon name="warning" className="mt-0.5 shrink-0" />}
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {displayText(v.name)}: {volumeSourceText(v.source)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {data.containers
          .filter((c) => c.mounts.length > 0 || c.liveness !== null || c.readiness !== null || c.startup !== null)
          .map((c) => (
            <div key={c.name} data-testid={`inspector-podspec-container-${c.name}`} className="mt-1.5">
              <div className="mono font-medium">
                {displayText(c.name)}
                {c.kind === "init" ? " (init)" : c.kind === "ephemeral" ? " (ephemeral)" : ""}
              </div>
              {c.mounts.length > 0 && (
                <ul data-testid={`inspector-mounts-${c.name}`} className="mt-0.5 flex flex-col gap-0.5">
                  {c.mounts.map((m, i) => (
                    <li key={`${m.mountPath}-${i}`} className="mono [overflow-wrap:anywhere]">
                      {mountText(m)}
                    </li>
                  ))}
                </ul>
              )}
              {c.liveness !== null && (
                <div data-testid={`inspector-probe-${c.name}-liveness`} className="mono mt-0.5 [overflow-wrap:anywhere]">
                  Liveness: {probeText(c.liveness)}
                </div>
              )}
              {c.readiness !== null && (
                <div data-testid={`inspector-probe-${c.name}-readiness`} className="mono mt-0.5 [overflow-wrap:anywhere]">
                  Readiness: {probeText(c.readiness)}
                </div>
              )}
              {c.startup !== null && (
                <div data-testid={`inspector-probe-${c.name}-startup`} className="mono mt-0.5 [overflow-wrap:anywhere]">
                  Startup: {probeText(c.startup)}
                </div>
              )}
            </div>
          ))}

        {data.tolerations.length > 0 && (
          <div className="mt-1.5">
            <span className="text-muted">Tolerations</span>
            <ul data-testid="inspector-tolerations" className="mt-0.5 flex flex-col gap-0.5">
              {data.tolerations.map((t, i) => (
                <li key={i} className="mono [overflow-wrap:anywhere]">
                  {tolerationText(t)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {data.nodeSelector.length > 0 && (
          <div className="mt-1.5">
            <span className="text-muted">Node-Selectors</span>
            <ul data-testid="inspector-node-selector" className="mt-0.5 flex flex-col gap-0.5">
              {data.nodeSelector.map((kv, i) => (
                <li key={`${kv.key}-${i}`} className="mono [overflow-wrap:anywhere]">
                  {nodeSelectorText(kv)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {data.affinity !== null && (
          <p data-testid="inspector-affinity" className="mono mt-1.5 [overflow-wrap:anywhere]">
            Affinity: {affinityText(data.affinity)}
          </p>
        )}

        {data.truncated && (
          <p data-testid="inspector-podspec-truncated" role="status" className="mt-1.5 text-warn">
            Pod spec truncated — some entries were cut to fit the inspector bounds.
          </p>
        )}
      </>
    );
  }

  return <>{body}</>;
}

export default function InspectorPodSpec({ section, ...props }: InspectorPodSpecProps) {
  if (section === undefined) {
    return (
      <section data-testid="inspector-podspec" aria-label="Pod spec">
        <h3 className="font-medium text-muted">Pod spec</h3>
        <PodSpecBody {...props} />
      </section>
    );
  }
  return (
    <section data-testid="inspector-podspec" aria-label="Pod spec">
      <InspectorSection id="spec" title="Pod spec" open={section.open} onToggle={section.onToggle}>
        <PodSpecBody {...props} />
      </InspectorSection>
    </section>
  );
}
