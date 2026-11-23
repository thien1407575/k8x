/**
 * Generic object Inspector (CS-21-2a; design.md section 21-2a "ObjectInspector
 * DOM contract"). Props + test ids frozen by `ObjectInspector.test.tsx`.
 *
 * - root `<section data-testid="object-inspector" aria-label="Inspector">`;
 *   header: `object-inspector-kind` (text = `snapshot.kindLabel` or the gvr
 *   resource segment), `object-inspector-name` (text = name), a toolbar
 *   `<div role="toolbar" aria-label="Object actions">` holding `actions` and a
 *   Close button `object-inspector-close` (aria-label "Close inspector").
 *   `Escape` inside the section calls `onClose`.
 * - Overview section `object-inspector-overview`: one labelled row per
 *   `overviewRows(snapshot.columns, snapshot.row)`; absent snapshot: the
 *   section is omitted.
 * - Manifest section `object-inspector-manifest`: on mount calls
 *   `loadManifest(clusterId, ref)` once; states `object-inspector-loading`,
 *   `object-inspector-error` (role alert, message text + Retry button
 *   `object-inspector-retry` that re-calls), loaded: `<pre>` text (text node
 *   only, never HTML). `view.masked` shows `object-inspector-masked`
 *   ("Secret values are hidden"). A cluster-scoped ref works (namespace null).
 * - invalid target: `object-inspector-invalid` (role alert), no load.
 * - CS-21-2c: when BOTH optional `loadObject` and `loadEvents` are given, the
 *   body is `ObjectBody` (Metadata + JSON + Events, `object-body*` testids)
 *   and the manifest section/load above is skipped entirely (OQ-b ruling:
 *   either loader absent ⇒ the legacy YAML path, unchanged).
 *
 * Every cluster string (overview cells, manifest text, error hint) renders as
 * a React text node — never raw HTML (ESLint-enforced; ui-ux §7). The panel is
 * docked in the right zone: it closes ONLY by Esc or the X button, never on an
 * outside click (maintainer ruling, design-review.md).
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Activity } from "../../lib/shell/activity";
import type { ManifestView, ResourceRef } from "../../lib/bindings";
// CS-21-2c: use the api aliases (`ResourceEvents_Serialize`), NOT the bindings
// union — the loaders resolve to the Serialize shapes, same as ObjectBody.
import type { ObjectView, ResourceEvents, TableColumn, TableRow } from "../../lib/api";
import { resourceConfigmapData, resourceSecretKeys, secretReveal } from "../../lib/api";
import type { ConfigDataLoaders } from "../../lib/configData/types";
import { objectRefOf, overviewRows } from "../../lib/inspect/object";
import type { ServiceForwardController } from "../../lib/portForward/service";
import Icon from "../icons/Icon";
import ObjectBody from "./object/ObjectBody";
import { errorText } from "./InspectorView";
import TopologyPanel from "../topology/TopologyPanel";
import type { TopologyApi } from "../../lib/topology/useTopology";
import type { TopoNode, TopologyRoot } from "../../lib/bindings";

export type ObjectSnapshot = { kindLabel: string; columns: readonly TableColumn[]; row: TableRow };

/** CS-24 24-2 (OQ-24-22): default config-data loaders for the ObjectBody
 *  path — module-level constant (stable identity). ObjectBody renders the
 *  ConfigMap/Secret data sections ONLY for those two kinds; every other
 *  kind and the legacy manifest path are unchanged. */
const CONFIG_DATA_LOADERS: ConfigDataLoaders = {
  loadConfigMapData: resourceConfigmapData,
  loadSecretKeys: resourceSecretKeys,
  revealSecret: secretReveal,
};

export type ObjectInspectorProps = {
  activity: Activity;
  snapshot?: ObjectSnapshot | null;
  loadManifest: (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
  /** CS-21-2c (additive): when BOTH `loadObject` and `loadEvents` are given the
   *  body is `ObjectBody` (Overview + JSON + Events) and `loadManifest` is not
   *  called. Either one absent ⇒ the legacy YAML manifest path (OQ-b ruling:
   *  the fallback stays; `ObjectInspector.test.tsx` is unchanged). */
  loadObject?: (clusterId: string, target: ResourceRef) => Promise<ObjectView>;
  loadEvents?: (clusterId: string, target: ResourceRef) => Promise<ResourceEvents>;
  actions?: ReactNode;
  /** CS-21-2d pass-through to ObjectBody (see its props). */
  resolveOwner?: (apiVersion: string, kind: string) => { gvr: string; namespaced: boolean } | null;
  onShowResource?: (args: { gvr: string; namespace: string; select: string }) => void;
  /** CS-25-2 pass-through to ObjectBody (OQ-25-16): Service port-forward
   *  wiring; absent ⇒ the Service section stays read-only. */
  serviceForward?: ServiceForwardController;
  /** CS-33 (33-3b, additive): present => an Overview / Topology tablist. The
   *  Topology panel mounts lazily on first select (zero calls before) and
   *  stays mounted afterwards; absent => the DOM is unchanged. */
  topology?: {
    root: TopologyRoot;
    namespace: string;
    context: string;
    api?: TopologyApi;
    onOpenNode: (node: TopoNode) => void;
  };
  onClose: () => void;
};

export default function ObjectInspector({
  activity,
  snapshot,
  loadManifest,
  loadObject,
  loadEvents,
  actions,
  resolveOwner,
  onShowResource,
  serviceForward,
  topology,
  onClose,
}: ObjectInspectorProps) {
  const [tab, setTab] = useState<"overview" | "topology">("overview");
  // Lazy: the panel (and its single fetch) exists only once the tab was selected.
  const [topologySeen, setTopologySeen] = useState(false);
  const [view, setView] = useState<ManifestView | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Bumped by Retry to re-run the load effect (same activity args).
  const [loadTick, setLoadTick] = useState(0);
  const reload = useCallback(() => setLoadTick((t) => t + 1), []);

  const { clusterId, namespace, target } = activity;
  const ref = objectRefOf(activity);
  // CS-21-2c: both new loaders given ⇒ ObjectBody owns the load; the legacy
  // manifest effect below must not fire (OQ-b: either absent ⇒ legacy path).
  const useObjectBody = loadObject !== undefined && loadEvents !== undefined;
  // Latest loader without making it an effect dependency: callers often pass
  // an inline closure (a new identity each render) — the load must still fire
  // exactly once per mount / target / retry, not once per render.
  const loadRef = useRef(loadManifest);
  loadRef.current = loadManifest;

  // Mount → ONE load; Retry re-runs it. The per-run `alive` flag discards a
  // result after unmount (or after a newer load superseded this one).
  useEffect(() => {
    if (useObjectBody) return; // ObjectBody loads the view + events itself
    const r = objectRefOf({ namespace, target });
    if (r === null) return; // invalid target: alert frame, zero calls
    let alive = true;
    setError(null);
    loadRef.current(clusterId, r).then(
      (v) => {
        if (!alive) return;
        setView(v);
      },
      (err: unknown) => {
        if (!alive) return;
        setError(err);
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, target, loadTick, useObjectBody]);

  /** Esc closes the panel (focus anywhere inside it); never bubbles to App. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  const kindLabel = snapshot?.kindLabel ?? ref?.resource ?? "";
  const name = ref?.name ?? "";
  const overview = snapshot != null ? overviewRows(snapshot.columns, snapshot.row) : null;

  let body: ReactNode;
  if (ref === null) {
    body = (
      <div
        data-testid="object-inspector-invalid"
        role="alert"
        className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs text-err"
      >
        Invalid inspector target
      </div>
    );
  } else if (loadObject !== undefined && loadEvents !== undefined) {
    // CS-21-2c: the new body (Metadata + JSON + Events) replaces the YAML
    // manifest section; `loadManifest` is never called on this path.
    body = (
      <ObjectBody
        clusterId={clusterId}
        target={ref}
        loadView={loadObject}
        loadEvents={loadEvents}
        resolveOwner={resolveOwner}
        onShowResource={onShowResource}
        configData={CONFIG_DATA_LOADERS}
        serviceForward={serviceForward}
      />
    );
  } else if (error !== null) {
    body = (
      <div
        data-testid="object-inspector-error"
        role="alert"
        className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs"
      >
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          {errorText(error)}
        </p>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="object-inspector-retry"
            onClick={reload}
            className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else if (view === null) {
    body = (
      <div data-testid="object-inspector-loading" aria-busy="true" className="flex flex-col gap-2 p-3">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
        ))}
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col">
        {view.masked && (
          <p data-testid="object-inspector-masked" className="border-b border-border px-3 py-2 text-xs text-muted">
            Secret values are hidden
          </p>
        )}
        <pre
          data-testid="object-inspector-manifest"
          className="mono whitespace-pre-wrap break-all p-3 text-xs text-fg"
        >
          {view.text}
        </pre>
      </div>
    );
  }

  const overviewAndBody = (
    <>
      {/* Overview from the table-row snapshot (absent on a reloaded tab). */}
      {overview !== null && (
        <div data-testid="object-inspector-overview" className="border-b border-border px-3 py-2 text-xs">
          {overview.map((r) => (
            <div key={r.label} className="flex gap-2 py-0.5">
              <span className="w-28 shrink-0 text-muted">{r.label}</span>
              <span className="mono min-w-0 break-all text-fg">{r.value}</span>
            </div>
          ))}
        </div>
      )}
      {body}
    </>
  );

  return (
    <section
      data-testid="object-inspector"
      aria-label="Inspector"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-1 flex-col overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-accent"
    >
      {/* Header: kind + name on the left, the actions toolbar on the right. */}
      <div className="flex items-start justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <p data-testid="object-inspector-kind" className="truncate text-xs text-muted">
            {kindLabel}
          </p>
          <h2 data-testid="object-inspector-name" className="mono truncate text-sm font-semibold" title={name}>
            {name}
          </h2>
        </div>
        <div role="toolbar" aria-label="Object actions" className="flex shrink-0 items-center gap-1">
          {actions}
          <button
            type="button"
            data-testid="object-inspector-close"
            aria-label="Close inspector"
            onClick={onClose}
            className="rounded border border-border px-1.5 py-0.5 text-muted hover:text-fg"
          >
            <Icon name="close" className="shrink-0" />
          </button>
        </div>
      </div>
      {topology !== undefined && (
        <div role="tablist" aria-label="Inspector views" data-testid="object-inspector-tabs" className="flex gap-1 border-b border-border px-3 pt-1">
          {(["overview", "topology"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`object-inspector-tab-${t}-btn`}
              data-testid={`object-inspector-tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`object-inspector-panel-${t}`}
              tabIndex={tab === t ? 0 : -1}
              onClick={() => {
                setTab(t);
                if (t === "topology") setTopologySeen(true);
              }}
              className={`rounded-t px-3 py-1 text-xs ${tab === t ? "border-b-2 border-accent text-fg" : "text-muted hover:text-fg"}`}
            >
              {t === "overview" ? "Overview" : "Topology"}
            </button>
          ))}
        </div>
      )}
      {topology === undefined ? (
        overviewAndBody
      ) : (
        <div
          id="object-inspector-panel-overview"
          role="tabpanel"
          aria-labelledby="object-inspector-tab-overview-btn"
          className={tab === "overview" ? "flex flex-col" : "hidden"}
        >
          {overviewAndBody}
        </div>
      )}
      {topology !== undefined && topologySeen && (
        <div
          id="object-inspector-panel-topology"
          role="tabpanel"
          aria-labelledby="object-inspector-tab-topology-btn"
          className={tab === "topology" ? "flex min-h-0 flex-1 flex-col" : "hidden"}
        >
          <TopologyPanel
            clusterId={clusterId}
            context={topology.context}
            namespace={topology.namespace}
            root={topology.root}
            api={topology.api}
            onOpenNode={topology.onOpenNode}
          />
        </div>
      )}
    </section>
  );
}