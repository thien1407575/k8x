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
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Activity } from "../../lib/shell/activity";
import { EMPTY_GLYPH } from "../../lib/table/emptyGlyph";
import type { ManifestView, ResourceRef } from "../../lib/bindings";
// CS-21-2c: use the api aliases (`ResourceEvents_Serialize`), NOT the bindings
// union — the loaders resolve to the Serialize shapes, same as ObjectBody.
import type { ObjectView, ResourceEvents, TableColumn, TableRow } from "../../lib/api";
import { resourceConfigmapData, resourceSecretKeys, secretReveal } from "../../lib/api";
import type { ConfigDataLoaders } from "../../lib/configData/types";
import { objectRefOf, overviewRows } from "../../lib/inspect/object";
import type { ServiceForwardController } from "../../lib/portForward/service";
import Icon from "../icons/Icon";
import { copyText } from "../../lib/clipboard";
import { displayText } from "../../lib/inspect/inspect";
import InspectorRelated, { type OwnerRefView } from "./InspectorRelated";
import { useSectionState, type SectionDef } from "../../lib/inspect/sectionState";
import InspectorFrame, { type FrameState } from "./frame/InspectorFrame";
import IconButton from "../icons/IconButton";
import { inspectorModelOf, type InspectorTabId } from "../../lib/inspect/inspectorModel";
import { certBadgeOf, kindBlocksOf, nodeBadgeOf, type KindBlock } from "../../lib/inspect/kindBlocks";
import NodePods from "./object/NodePods";
import ObjectBody, { type ObjectBodyStatus } from "./object/ObjectBody";
import { errorText } from "./InspectorView";
import TopologyPanel from "../topology/TopologyPanel";
import type { TopologyApi } from "../../lib/topology/useTopology";
import type { TopoNode, TopologyRoot } from "../../lib/bindings";
import { workloadHealthOf, workloadKindOf } from "../../lib/inspect/workload/health";
import { ownsChild, warningsFor } from "../../lib/inspect/workload/related";
import { useWarningEvents } from "../../lib/inspect/workload/useWarningEvents";
import HealthChip from "./workload/HealthChip";
import WorkloadOverview from "./workload/WorkloadOverview";
import { useWorkloadChildren } from "./workload/useWorkloadChildren";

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

/** CS-48: host handler for a model action id the inspector cannot bind itself (Node ops, Namespace scope). */
export type ModelActionId = "cordon" | "uncordon" | "drain" | "use-namespace";
export type ModelActionBinding = { onClick: () => void; disabledReason?: string };

export type ObjectInspectorProps = {
  activity: Activity;
  /** CS-48: handlers for Node `cordon|uncordon|drain` and Namespace `use-namespace`. An id with no
   *  entry renders nothing; `disabledReason` set => disabled icon with the reason as tooltip. */
  modelActions?: Partial<Record<ModelActionId, ModelActionBinding>>;
  snapshot?: ObjectSnapshot | null;
  loadManifest: (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
  /** CS-21-2c (additive): when BOTH `loadObject` and `loadEvents` are given the
   *  body is `ObjectBody` (Overview + JSON + Events) and `loadManifest` is not
   *  called. Either one absent ⇒ the legacy YAML manifest path (OQ-b ruling:
   *  the fallback stays; `ObjectInspector.test.tsx` is unchanged). */
  loadObject?: (clusterId: string, target: ResourceRef) => Promise<ObjectView>;
  loadEvents?: (clusterId: string, target: ResourceRef) => Promise<ResourceEvents>;
  /** Header icon row extras (CS-46: ResourceActions `presentation="frame"` row part). */
  actions?: ReactNode;
  /** CS-46: items appended to the ⋯ menu (ResourceActions frame menu part = the only Delete). */
  menuActions?: ReactNode;
  /** CS-46: bound Edit YAML action; absent => no Edit YAML button (no dead buttons). */
  onEditYaml?: () => void;
  /** CS-21-2d pass-through to ObjectBody (see its props). */
  resolveOwner?: (apiVersion: string, kind: string) => { gvr: string; namespaced: boolean } | null;
  onShowResource?: (args: { gvr: string; namespace: string; select: string }) => void;
  /** CS-47: present => a Logs icon per pod row of a workload overview (host: the CS-15 `openLogs`). */
  onOpenLogs?: (pod: { namespace: string; name: string }) => void;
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
  /** CS-34-3 type-only stubs (no behaviour yet): `inspector.rememberCollapsed`; default true. */
  rememberSections?: boolean;
  /** CS-34-3: `inspector.sectionShortcuts`; default false. */
  sectionShortcuts?: boolean;
  /** CS-34-3: `inspector.keepDeletedSnapshot`; default true (never applies to Secrets). */
  keepDeletedSnapshot?: boolean;
  /** CS-34-3 / 34-5b: `inspector.serviceEndpoints`; default true. */
  serviceEndpoints?: boolean;
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** The loaded document (already parsed once by ObjectBody; re-read from its pretty JSON). */
function docOf(jsonText: string | null): Rec | null {
  if (jsonText === null) return null;
  try {
    const d: unknown = JSON.parse(jsonText);
    return isRec(d) ? d : null;
  } catch {
    return null;
  }
}

/** `metadata.ownerReferences` of the loaded document as owner views (CS-46 Related tab). */
function ownersOf(doc: Rec | null): OwnerRefView[] {
  const meta = doc !== null && isRec(doc.metadata) ? doc.metadata : null;
  const refs = meta !== null && Array.isArray(meta.ownerReferences) ? meta.ownerReferences.filter(isRec) : [];
  return refs.map((o) => ({
    apiVersion: typeof o.apiVersion === "string" ? o.apiVersion : "",
    kind: typeof o.kind === "string" ? o.kind : "?",
    name: typeof o.name === "string" ? o.name : "?",
  }));
}

const keyCount = (v: unknown): number => (isRec(v) ? Object.keys(v).length : 0);

/** One `label value` pair of the summary strip (cluster text through `displayText`). */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex gap-1">
      <span className="text-muted">{label}</span>
      <span className="mono">{children}</span>
    </span>
  );
}

const CHIP = "rounded border border-border px-1.5 py-0.5";

/** Summary strip per kind (ui-ux §5): Service / ConfigMap / Secret; other kinds none.
 *  A Secret shows the key COUNT only — never a key name or value. */
function summaryOf(resource: string, doc: Rec): ReactNode {
  if (resource === "services") {
    const spec = isRec(doc.spec) ? doc.spec : {};
    const ports = Array.isArray(spec.ports) ? spec.ports.filter(isRec) : [];
    const portText = ports
      .slice(0, 4)
      .map((p) => `${typeof p.port === "number" ? p.port : "?"}/${typeof p.protocol === "string" ? displayText(p.protocol) : "TCP"}`)
      .join(", ");
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Fact label="Cluster IP">{typeof spec.clusterIP === "string" ? displayText(spec.clusterIP) : EMPTY_GLYPH}</Fact>
        <Fact label="Ports">{portText === "" ? EMPTY_GLYPH : `${portText}${ports.length > 4 ? ` +${ports.length - 4}` : ""}`}</Fact>
      </div>
    );
  }
  if (resource === "configmaps") {
    const binary = keyCount(doc.binaryData);
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Fact label="Keys">{keyCount(doc.data) + binary}</Fact>
        <Fact label="Binary">{binary}</Fact>
      </div>
    );
  }
  if (resource === "secrets") {
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Fact label="Keys">{keyCount(doc.data)}</Fact>
      </div>
    );
  }
  return undefined;
}

/** CS-46 §5: identity of the shown object. State of one object never survives a change of it. */
export default function ObjectInspector(props: ObjectInspectorProps) {
  const a = props.activity;
  return <ObjectInspectorInner key={`${a.clusterId}|${a.namespace}|${a.target}`} {...props} />;
}

const TAB_LABEL: Readonly<Record<InspectorTabId, string>> = {
  overview: "Overview",
  topology: "Topology",
  yaml: "YAML",
  events: "Events",
  related: "Related",
};

function ObjectInspectorInner({
  activity,
  snapshot,
  loadManifest,
  loadObject,
  loadEvents,
  actions,
  menuActions,
  modelActions,
  onEditYaml,
  resolveOwner,
  onShowResource,
  onOpenLogs,
  serviceForward,
  serviceEndpoints = true,
  topology,
  onClose,
  rememberSections = true,
  sectionShortcuts = false,
  keepDeletedSnapshot = true,
}: ObjectInspectorProps) {
  const [tab, setTab] = useState<"overview" | "topology">("overview");
  // Lazy: the panel (and its single fetch) exists only once the tab was selected.
  const [topologySeen, setTopologySeen] = useState(false);
  // CS-46: the frame's selected tab (the legacy `tab` above serves the manifest path only).
  const [frameTab, setFrameTab] = useState<InspectorTabId>("overview");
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

  // CS-34-1c: frame state (used only on the ObjectBody path). Section ids:
  // Service `ports`, ConfigMap/Secret `data`, every kind `metadata`/`events`/`json`.
  const rootRef = useRef<HTMLElement>(null);
  const resource = ref?.resource ?? "object";
  const [bodyStatus, setBodyStatus] = useState<ObjectBodyStatus>({ phase: "loading", jsonText: null, lastSeen: null });
  // Header Refresh: bumps the token ObjectBody / its sections / events react to.
  const [refreshTick, setRefreshTick] = useState(0);
  const refresh = useCallback(() => setRefreshTick((t) => t + 1), []);
  const defs: readonly SectionDef[] = [
    ...(resource === "services" ? [{ id: "ports", title: "Ports", defaultOpen: true }] : []),
    ...(resource === "services" && serviceEndpoints ? [{ id: "endpoints", title: "Endpoints", defaultOpen: true }] : []),
    ...(resource === "configmaps" || resource === "secrets" ? [{ id: "data", title: "Data", defaultOpen: true }] : []),
    { id: "metadata", title: "Metadata", defaultOpen: true },
    { id: "events", title: "Events", defaultOpen: true },
    // R-1c-1 / R-3-1: Raw JSON is collapsed by default (ui-ux §2).
    { id: "json", title: "Raw JSON", defaultOpen: false },
  ];
  const sectionState = useSectionState(resource, defs, { remember: rememberSections });
  // A deleted Secret is never kept (spec "Secret deleted while revealed"); other
  // kinds follow `inspector.keepDeletedSnapshot`.
  const keepSnapshot = keepDeletedSnapshot && resource !== "secrets";
  const doc = useMemo(() => docOf(bodyStatus.jsonText), [bodyStatus.jsonText]);
  // CS-47: workload kinds only; every other kind makes no workload call (hooks stay `enabled: false`).
  const gvrKey =
    ref === null ? "" : ref.group === "" ? `${ref.version}/${ref.resource}` : `${ref.group}/${ref.version}/${ref.resource}`;
  const wKind = workloadKindOf(gvrKey);
  const wNs = ref?.namespace ?? null;
  const wName = ref?.name ?? "";
  const wEnabled = useObjectBody && wKind !== null && doc !== null && wNs !== null;
  const wEvents = useWarningEvents({ clusterId, namespace: wNs, tick: refreshTick, enabled: wEnabled });
  const wLists = useWorkloadChildren({ clusterId, namespace: wNs ?? "", kind: wKind, name: wName, doc, tick: refreshTick, enabled: wEnabled });
  const wWarnings =
    wKind !== null && wEvents.status === "ready" ? warningsFor(wEvents.columns, wEvents.rows, { kind: wKind, name: wName, namespace: wNs }) : null;
  let lastJobFailed = false;
  if (wKind === "CronJob" && wLists.jobs.status === "ready") {
    const cols = wLists.jobs.columns.map((c) => c.toLowerCase());
    const at = cols.indexOf("status");
    const newest = wLists.jobs.rows
      .filter((r) => ownsChild({ kind: "CronJob", name: wName }, "Job", r.name))
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
    lastJobFailed = newest !== undefined && at >= 0 && newest.cells[at] === "Failed";
  }
  const wHealth = wEnabled && wKind !== null && doc !== null ? workloadHealthOf(wKind, doc, { warnings: wWarnings, lastJobFailed }) : null;
  // CS-48: kind blocks (RBAC / Ingress / Certificate) from the loaded document. The clock is read
  // here (host), never inside the pure model. ONE model badge: workload health (CS-47) or the
  // Certificate badge, composed by kind, never overwritten (design-review B1/B2).
  const refNamespace = ref?.namespace ?? null;
  const kindExtras = useMemo(() => {
    if (doc === null) return { blocks: [] as KindBlock[], badge: null, unschedulable: null as boolean | null };
    const docKind = typeof doc.kind === "string" ? doc.kind : "";
    const docApi = typeof doc.apiVersion === "string" ? doc.apiVersion : "";
    const now = Date.now();
    const spec = isRec(doc.spec) ? doc.spec : null;
    const isNode = docKind === "Node" && docApi === "v1";
    return {
      blocks: kindBlocksOf(docKind, docApi, doc, { namespace: refNamespace, now }),
      badge:
        docKind === "Certificate" && docApi === "cert-manager.io/v1" ? certBadgeOf(doc, now) : isNode ? nodeBadgeOf(doc) : null,
      unschedulable: isNode ? spec?.unschedulable === true : null,
    };
  }, [doc, refNamespace]);
  // Copy name: always the route-validated name from the target, never cluster text.
  const [copyStatus, setCopyStatus] = useState<"Copied" | "Copy failed" | null>(null);
  const refName = ref?.name ?? null;
  const onCopyName = useCallback(() => {
    if (refName === null) return;
    copyText(refName).then(
      () => setCopyStatus("Copied"),
      () => setCopyStatus("Copy failed"),
    );
  }, [refName]);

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

  // CS-46 §2: kind, tabs and actions come from the model (gvr, never the row snapshot).
  const model =
    ref === null
      ? null
      : inspectorModelOf({
          gvr: gvrKey,
          namespace: ref.namespace ?? null,
          name: ref.name,
          badge: wHealth === null ? kindExtras.badge : { tone: wHealth.tone, text: wHealth.label },
          unschedulable: kindExtras.unschedulable,
          caps: { topology: topology !== undefined, logs: false, shell: false, portForward: false, scale: false, restart: false },
        });
  // A tab outside the model can never stay selected (§5).
  const selected: InspectorTabId = model !== null && model.tabs.includes(frameTab) ? frameTab : "overview";
  const bodyPart = selected === "events" || selected === "yaml" ? selected : "overview";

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
        refreshToken={refreshTick}
        serviceEndpoints={serviceEndpoints}
        kindBlocks={kindExtras.blocks}
        frame={{ sections: sectionState, onStatus: setBodyStatus, keepSnapshot, part: bodyPart }}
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
          className="mono whitespace-pre-wrap [overflow-wrap:anywhere] p-3 text-xs text-fg"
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
              <span className="mono min-w-0 [overflow-wrap:anywhere] text-fg">{r.value}</span>
            </div>
          ))}
        </div>
      )}
      {body}
    </>
  );

  const tabsEl =
    topology !== undefined ? (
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
    ) : null;
  const overviewPanelEl =
    topology === undefined ? (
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
    );
  const topologyEl =
    topology !== undefined && topologySeen ? (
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
          rootHealth={wHealth === null ? undefined : { id: `${topology.root.kind}/${topology.root.name}`, tone: wHealth.tone }}
        />
      </div>
    ) : null;

  // CS-34-1c: the ObjectBody path runs on the shared frame. The legacy YAML
  // path and the invalid-target alert keep the original header below.
  if (useObjectBody && ref !== null) {
    const deleted = bodyStatus.phase === "deleted" && bodyStatus.lastSeen !== null;
    const loaded = bodyStatus.phase === "ok" || bodyStatus.phase === "deleted";
    const frameState: FrameState =
      deleted && bodyStatus.lastSeen !== null ? { kind: "deleted", lastSeen: bodyStatus.lastSeen } : { kind: "ready" };
    // Not kept (setting off, or any Secret): no snapshot, so no section chips.
    const dropped = deleted && !keepSnapshot;
    const typeChip =
      doc === null || dropped
        ? null
        : resource === "services" && isRec(doc.spec) && typeof doc.spec.type === "string"
          ? doc.spec.type
          : resource === "secrets" && typeof doc.type === "string"
            ? doc.type
            : null;
    const chips = (
      <>
        {/* Test hooks kept from the pre-frame header (R-1c-5); the visible name is the frame heading. */}
        <span data-testid="object-inspector-name" aria-hidden="true" className="sr-only">
          {name}
        </span>
        <span data-testid="object-inspector-kind" aria-hidden="true" className="sr-only">
          {kindLabel}
        </span>
        {ref.namespace !== null && <span className={CHIP}>{displayText(ref.namespace)}</span>}
        {typeChip !== null && <span className={CHIP}>{displayText(typeChip)}</span>}
        {copyStatus !== null && (
          <span role="status" className={copyStatus === "Copied" ? "text-ok" : "text-err"}>
            {copyStatus}
          </span>
        )}
      </>
    );
    // CS-46 §4: the icon row is built from model.actions; the host binds ids to handlers.
    // An action with no bound handler is not rendered (no dead buttons). Host extras
    // (Scale/Restart) are inert once deleted; Delete lives only in the ⋯ menu.
    const copyKubectl = (): void => {
      const res = ref.group === "" ? ref.resource : `${ref.resource}.${ref.group}`;
      const ns = ref.namespace === null ? "" : ` -n ${ref.namespace}`;
      void copyText(`kubectl get ${res} ${ref.name}${ns}`).catch(() => undefined);
    };
    const rowActions = (
      <>
        {model !== null &&
          model.actions.map((act) => {
            if (act.id === "refresh") {
              return (
                <IconButton key={act.id} icon={act.icon} label={act.label} data-testid="object-inspector-refresh" disabled={deleted} onClick={refresh} />
              );
            }
            if (act.id === "copy-name") {
              return <IconButton key={act.id} icon={act.icon} label={act.label} data-testid="object-inspector-copy-name" onClick={onCopyName} />;
            }
            if (act.id === "edit-yaml" && onEditYaml !== undefined) {
              return (
                <IconButton key={act.id} icon={act.icon} label={act.label} data-testid="object-inspector-edit-yaml" disabled={deleted} onClick={onEditYaml} />
              );
            }
            if (act.id === "cordon" || act.id === "uncordon" || act.id === "drain" || act.id === "use-namespace") {
              const binding = modelActions?.[act.id];
              if (binding === undefined) return null;
              const reason = binding.disabledReason;
              const reasonId = `object-inspector-${act.id}-reason`;
              return (
                <Fragment key={act.id}>
                  <IconButton
                    icon={act.icon}
                    label={act.label}
                    data-testid={`object-inspector-${act.id}`}
                    disabled={deleted || reason !== undefined}
                    title={reason === undefined ? undefined : `${act.label}: ${reason}`}
                    aria-describedby={reason === undefined ? undefined : reasonId}
                    onClick={binding.onClick}
                  />
                  {reason !== undefined && (
                    <span id={reasonId} className="sr-only">
                      {reason}
                    </span>
                  )}
                </Fragment>
              );
            }
            return null;
          })}
        {actions !== undefined && actions !== null && (
          <span className="contents" inert={deleted ? true : undefined}>
            {actions}
          </span>
        )}
      </>
    );
    const menuEl = (
      <>
        {model?.menu.some((m) => m.id === "copy-kubectl") === true && (
          <button
            type="button"
            role="menuitem"
            data-testid="object-inspector-copy-kubectl"
            onClick={copyKubectl}
            className="rounded px-2 py-1 text-left text-fg hover:bg-panel2"
          >
            Copy kubectl command
          </button>
        )}
        {menuActions !== undefined && menuActions !== null && (
          <span className="contents" inert={deleted ? true : undefined}>
            {menuActions}
          </span>
        )}
      </>
    );
    const tabItems = (model?.tabs ?? ["overview"]).map((id) => ({ id, label: TAB_LABEL[id] }));
    return (
      <section
        ref={rootRef}
        data-testid="object-inspector"
        aria-label="Inspector"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex min-h-0 flex-1 flex-col overflow-hidden outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <InspectorFrame
          idPrefix="object-inspector"
          ariaLabel={`${model?.kind ?? kindLabel} ${name}`}
          kindLabel={model?.kind ?? kindLabel}
          name={name}
          eyebrow={model?.eyebrow ?? kindLabel}
          chips={chips}
          badge={
            model?.badge != null && !deleted ? (
              <HealthChip
                data-testid="object-inspector-badge"
                tone={model.badge.tone}
                label={model.badge.text}
                title={wWarnings !== null ? `${wWarnings.count} warning events in the last hour` : undefined}
              />
            ) : undefined
          }
          actions={rowActions}
          menu={menuEl}
          summary={loaded && !dropped && doc !== null ? summaryOf(resource, doc) : undefined}
          sections={[]}
          state={frameState}
          onClose={onClose}
          sectionShortcuts={sectionShortcuts}
          tabs={{
            items: tabItems,
            selected,
            onSelect: (id) => {
              const next = id as InspectorTabId;
              setFrameTab(next);
              if (next === "topology") setTopologySeen(true);
            },
          }}
        >
          {/* Fixed tree positions: the ONE ObjectBody mount owns the load (one per target);
              hidden attributes, never unmounting, switch tabs. */}
          {wKind !== null && wHealth !== null && doc !== null && wNs !== null && !dropped && (
            <div hidden={selected !== "overview"}>
              <WorkloadOverview
                kind={wKind}
                name={wName}
                namespace={wNs}
                doc={doc}
                health={wHealth}
                warnings={wWarnings}
                lists={wLists}
                active={selected === "overview"}
                onShowEvents={() => setFrameTab("events")}
                onShowResource={onShowResource}
                onOpenLogs={onOpenLogs}
              />
            </div>
          )}
          {overview !== null && (
            <div hidden={selected !== "overview"} data-testid="object-inspector-overview" className="border-b border-border px-3 py-2 text-xs">
              {overview.map((r) => (
                <div key={r.label} className="flex gap-2 py-0.5">
                  <span className="w-28 shrink-0 text-muted">{r.label}</span>
                  <span className="mono min-w-0 [overflow-wrap:anywhere] text-fg">{r.value}</span>
                </div>
              ))}
            </div>
          )}
          {resource === "nodes" && doc !== null && !dropped && (
            <div hidden={selected !== "overview"}>
              <NodePods clusterId={clusterId} node={name} onShowResource={onShowResource} />
            </div>
          )}
          <div hidden={selected === "topology" || selected === "related"}>{body}</div>
          {topology !== undefined && topologySeen && (
            <div hidden={selected !== "topology"} className="flex min-h-0 flex-1 flex-col">
              <TopologyPanel
                clusterId={clusterId}
                context={topology.context}
                namespace={topology.namespace}
                root={topology.root}
                api={topology.api}
                onOpenNode={topology.onOpenNode}
                rootHealth={wHealth === null ? undefined : { id: `${topology.root.kind}/${topology.root.name}`, tone: wHealth.tone }}
              />
            </div>
          )}
          <div hidden={selected !== "related"} data-testid="object-inspector-related" className="px-3 py-2 text-xs">
            <InspectorRelated
              owners={ownersOf(doc)}
              namespace={ref.namespace ?? null}
              resolveOwner={resolveOwner}
              onShowResource={onShowResource}
            />
          </div>
        </InspectorFrame>
      </section>
    );
  }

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
          <h2 data-testid="object-inspector-name" className="mono truncate text-sm text-fg" title={name}>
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
      {tabsEl}
      {overviewPanelEl}
      {topologyEl}
    </section>
  );
}