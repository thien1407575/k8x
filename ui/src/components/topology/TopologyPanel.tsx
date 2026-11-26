/**
 * CS-33 slice 33-3b - the topology panel: window banner, optional root form
 * (standalone mode), loading / error / graph states and the legend. The
 * cluster is the window's own (DECISIONS #34); nothing is fetched until a root
 * is known. No Storage use.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import type { TopologyRoot } from "../../lib/api";
import type { TopoNode } from "../../lib/bindings";
import { defaultTopologyApi, useTopology, type TopologyApi } from "../../lib/topology/useTopology";
import IconButton from "../icons/IconButton";
import TopologyGraph from "./TopologyGraph";
import TopologyLegend from "./TopologyLegend";

export interface TopologyPanelProps {
  clusterId: string;
  context: string;
  namespace: string;
  /** Absent = standalone: show the root form. */
  root?: TopologyRoot;
  api?: TopologyApi;
  onOpenNode: (node: TopoNode) => void;
}

const ROOT_KINDS: readonly TopologyRoot["kind"][] = [
  "Deployment",
  "StatefulSet",
  "DaemonSet",
  "CronJob",
  "Job",
  "ReplicaSet",
  "Service",
  "Ingress",
  "Pod",
];

const SPINNER_DELAY_MS = 200;

export default function TopologyPanel({
  clusterId,
  context,
  namespace,
  root,
  api = defaultTopologyApi,
  onOpenNode,
}: TopologyPanelProps): ReactElement {
  const [kind, setKind] = useState<TopologyRoot["kind"]>("Deployment");
  const [name, setName] = useState("");
  const [loaded, setLoaded] = useState<TopologyRoot | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const effective = root ?? loaded;
  const { result, refresh } = useTopology({ clusterId, namespace, root: effective, api });

  const [showSpinner, setShowSpinner] = useState(false);
  const loading = result?.state === "loading";
  useEffect(() => {
    if (!loading) {
      setShowSpinner(false);
      return;
    }
    // flushSync: the late spinner must paint on the timer tick itself (it is
    // not tied to any event, so there is no batch to wait for).
    const t = setTimeout(() => flushSync(() => setShowSpinner(true)), SPINNER_DELAY_MS);
    return () => clearTimeout(t);
  }, [loading]);

  const trimmed = name.trim();
  const load = (): void => {
    if (trimmed === "") return;
    setLoaded({ kind, name: trimmed });
  };

  return (
    <div ref={rootRef} data-testid="topology-panel" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
      <div data-testid="topology-banner" className="flex items-center justify-between gap-2 border-b border-border bg-bg2 px-2 py-1 text-sm text-muted">
        <span className="min-w-0 truncate">{`Topology — ${context} · ${namespace}`}</span>
        {effective !== null && (
          <IconButton icon="refresh" label="Refresh" data-testid="topo-refresh" onClick={refresh} />
        )}
      </div>
      {root === undefined && (
        <div className="flex items-center gap-2 border-b border-border px-2 py-1.5 text-xs">
          <label className="flex items-center gap-1 text-muted">
            Kind
            <select
              data-testid="topo-kind-select"
              value={kind}
              onChange={(e) => setKind(e.target.value as TopologyRoot["kind"])}
              className="rounded border border-border bg-panel px-1 py-0.5 text-fg"
            >
              {ROOT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 text-muted">
            Name
            <input
              data-testid="topo-name-input"
              type="text"
              value={name}
              maxLength={253}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  load();
                }
              }}
              className="mono w-56 rounded border border-border bg-panel px-1 py-0.5 text-fg"
            />
          </label>
          <button
            type="button"
            data-testid="topo-load"
            disabled={trimmed === ""}
            onClick={load}
            className="min-h-hit rounded border border-border px-2 py-0.5 text-fg outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            Load
          </button>
        </div>
      )}
      {result?.state === "loading" && showSpinner && (
        <div data-testid="topo-loading" role="status" aria-busy="true" className="px-3 py-2 text-xs text-muted">
          Loading topology…
        </div>
      )}
      {result?.state === "error" && (
        <div data-testid="topo-error" role="alert" className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs">
          <p className="font-medium text-err">{result.message}</p>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              data-testid="topo-retry"
              onClick={refresh}
              className="min-h-hit rounded border border-border bg-panel px-3 py-1 text-fg outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent"
            >
              Retry
            </button>
          </div>
        </div>
      )}
      {result?.state === "available" && (
        <>
          <TopologyGraph
            topology={result.topology}
            unavailable={result.unavailable}
            onOpen={onOpenNode}
            onEscape={() => rootRef.current?.focus()}
          />
          <TopologyLegend />
        </>
      )}
    </div>
  );
}
