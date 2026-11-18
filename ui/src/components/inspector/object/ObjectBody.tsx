/**
 * CS-21-2c body of the generic object panel (openspec/changes/
 * cs-21-nav-inspector, tasks.md "21-2c kickoff"; ui-ux.md §5.2). DOM contract
 * frozen by `ObjectBody.test.tsx`:
 *
 * - root `object-body`; document order Overview (Metadata) → JSON → Events;
 * - ONE view load per (clusterId, target VALUE); an inline loader never
 *   reloads; a target change (even back to a previous value) reloads and
 *   IMMEDIATELY shows loading — never the old object's data under the new
 *   target; out-of-order guard (review A1): only the LAST request's result
 *   renders; results after unmount are dropped;
 * - `object-body-loading` (aria-busy) until the view settles;
 * - ok: `object-body-overview` (Created, Deleted only when terminating, Name,
 *   Namespace omitted for cluster-scoped, Labels = first 3 chips
 *   `object-body-label` + `object-body-labels-more` "+N more");
 *   `object-body-masked` "Secret values are hidden" when masked;
 *   `object-body-json` = `<pre>` with the parsed document as a TEXT node;
 * - truncated: `object-body-toolarge` (/too large/ + /YAML/), no JSON;
 * - unparsable: `object-body-invalid` (role alert); load error:
 *   `object-body-error` (role alert, STATIC message — server text never
 *   echoed) + `object-body-retry` reloading ONLY the view;
 * - `ObjectEvents` is ALWAYS mounted below (a failing/too-large view never
 *   hides or blocks events).
 *
 * CS-21-2d (ui-ux §5.2, OQ-f..n rulings) adds, in document order:
 * - Metadata rows after Labels: Annotations (first 2 chips
 *   `object-body-annotation` + `object-body-annotations-more` "+N more",
 *   `kubectl.kubernetes.io/last-applied-configuration` excluded, em dash when
 *   none), Finalizers (`object-body-finalizer` chips or em dash), Controlled
 *   By (the CONTROLLER owner only: `object-body-controlledby` button when
 *   `resolveOwner` serves the kind AND `onShowResource` is given — click =>
 *   `onShowResource({gvr, namespace, select})`, namespace = the child's or
 *   "*" for a cluster-scoped owner; else `object-body-controlledby-text`
 *   plain text; row absent without a controller owner), and a CLOSED
 *   `object-body-ids` `<details>` holding `object-body-uid` (UID only — the
 *   backend strips resourceVersion/managedFields, OQ-m);
 * - kind sections `object-body-section-<id>` between Overview and JSON
 *   (chips `object-body-chip`, `object-body-section-notice`);
 * - generic kinds: `object-body-conditions` chips + `object-body-tree-spec` /
 *   `object-body-tree-status` (`object-body-tree-node` per node, native
 *   `details` first level open — OQ-n; `object-body-tree-more` "… N more").
 * Every cluster string is sanitized + capped by `parseObjectView` /
 * `objectSections` and rendered as a React text node (no raw HTML, no
 * auto-link, no untrusted text in attributes).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ObjectView } from "../../../lib/api";
import type { ResourceRef } from "../../../lib/bindings";
import { ageText } from "../../../lib/inspect/events";
import type { TreeNode, TreeResult } from "../../../lib/inspect/objectSections";
import { parseObjectView, type ParsedObjectView } from "../../../lib/inspect/objectView";
import Icon from "../../icons/Icon";
import type { ConfigDataLoaders } from "../../../lib/configData/types";
import ConfigMapSection from "./ConfigMapSection";
import SecretSection from "./SecretSection";
import ObjectEvents, { type LoadObjectEvents } from "./ObjectEvents";

export type LoadObjectView = (clusterId: string, target: ResourceRef) => Promise<ObjectView>;

export type ObjectBodyProps = {
  clusterId: string;
  target: ResourceRef;
  loadView: LoadObjectView;
  loadEvents: LoadObjectEvents;
  /** CS-21-2d: owner (apiVersion, kind) -> served resource, `null` if not served. */
  resolveOwner?: (apiVersion: string, kind: string) => { gvr: string; namespaced: boolean } | null;
  /** CS-21-2d: Controlled By click => registry `view.showResource {gvr, namespace, select}`. */
  onShowResource?: (args: { gvr: string; namespace: string; select: string }) => void;
  /** CS-24 24-2: loaders for the ConfigMap/Secret data sections; absent => none rendered. */
  configData?: ConfigDataLoaders;
  /** CS-24 24-2: true = stale/disconnected (re-mask at once). */
  stale?: boolean;
  /** CS-24 24-2: change = reload data + re-mask. */
  refreshToken?: number;
};

/** View state tagged with the target key it belongs to (see ObjectEvents). */
type ViewState =
  | { key: string; phase: "loading" }
  | { key: string; phase: "error" }
  | { key: string; phase: "ok"; parsed: ParsedObjectView };

/** "3d ago (2026-11-13T09:14:00Z)" — ui-ux §5.2 Created (age + timestamp). */
function createdText(createdAt: string | null): string {
  if (createdAt === null) return "—";
  const ms = Date.parse(createdAt);
  if (Number.isNaN(ms)) return createdAt;
  const secs = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  return `${ageText(secs)} ago (${createdAt})`;
}

/** One Metadata row: label | value (ui-ux §5.2 kv rows). No `title` tooltip:
 *  React does not escape `<`/`>` in attribute values, and the frozen pin
 *  (`ObjectBody.test.tsx`) forbids a literal "<img" anywhere in innerHTML —
 *  the full value stays visible in the JSON section below. */
function MetaRow({
  label,
  testId,
  value,
  warn = false,
}: {
  label: string;
  testId?: string;
  value: string;
  warn?: boolean;
}) {
  return (
    <div className="flex gap-2 py-0.5">
      <span className="w-28 shrink-0 text-muted">{label}</span>
      <span
        data-testid={testId}
        className={`mono min-w-0 break-all ${warn ? "text-warn" : "text-fg"}`}
      >
        {value}
      </span>
    </div>
  );
}

/** Excluded from the Annotations row (OQ-m: not shown elsewhere in 21-2d). */
const LAST_APPLIED = "kubectl.kubernetes.io/last-applied-configuration";

/** Shared chip look (ui-ux §5.2: mono text-xs on panel with border). */
const CHIP_CLASS = "mono max-w-full truncate rounded border border-border bg-panel px-1.5 py-0.5 text-xs text-fg";

/** One tree level: leaves are `key | value` rows; branches are native
 *  `details` (first level open, nested closed — OQ-n). EVERY node element
 *  carries `object-body-tree-node`; values are text nodes only. */
function TreeNodes({ nodes, depth }: { nodes: readonly TreeNode[]; depth: number }) {
  return (
    <div className="flex flex-col gap-0.5">
      {nodes.map((n, i) =>
        n.kind === "leaf" ? (
          <div key={`${n.key}-${i}`} data-testid="object-body-tree-node" className="flex gap-2">
            <span className="mono shrink-0 text-muted">{n.key}</span>
            <span className="mono min-w-0 break-all text-fg">{n.value}</span>
          </div>
        ) : (
          <details key={`${n.key}-${i}`} data-testid="object-body-tree-node" open={depth === 0}>
            <summary className="mono cursor-pointer text-muted">
              {n.key} {n.kind === "array" ? `[${n.count ?? 0}]` : `{${n.count ?? 0}}`}
            </summary>
            <div className="pl-3">
              {n.children !== undefined && n.children.length > 0 && <TreeNodes nodes={n.children} depth={depth + 1} />}
            </div>
          </details>
        ),
      )}
    </div>
  );
}

/** A spec/status tree section (generic kinds only). */
function TreeSection({ title, testId, tree }: { title: string; testId: string; tree: TreeResult }) {
  return (
    <div data-testid={testId} className="border-b border-border px-3 py-2 text-xs">
      <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">{title}</h3>
      <TreeNodes nodes={tree.nodes} depth={0} />
      {tree.more > 0 && (
        <p data-testid="object-body-tree-more" className="pt-1 text-muted">
          … {tree.more} more
        </p>
      )}
    </div>
  );
}

export default function ObjectBody({ clusterId, target, loadView, loadEvents, resolveOwner, onShowResource, configData, stale, refreshToken }: ObjectBodyProps) {
  const { group, version, resource, namespace, name } = target;
  // Value identity: a new object with the same fields is the SAME target.
  const key = JSON.stringify([clusterId, group, version, resource, namespace, name]);
  const [state, setState] = useState<ViewState>({ key, phase: "loading" });
  // Bumped by Retry to re-run the VIEW load only (events keep their state).
  const [viewTick, setViewTick] = useState(0);
  // Latest loader without making it an effect dependency (inline closures).
  const loadRef = useRef(loadView);
  loadRef.current = loadView;
  // Per-run request id: superseded loads (A→B→A) and unmount drop results;
  // the cleanup bump keeps React StrictMode's dev double-mount fresh.
  const runRef = useRef(0);

  useEffect(() => {
    const run = ++runRef.current;
    const ref: ResourceRef = { group, version, resource, namespace, name };
    setState({ key, phase: "loading" });
    loadRef.current(clusterId, ref).then(
      (v) => {
        if (runRef.current !== run) return;
        setState({ key, phase: "ok", parsed: parseObjectView(v) });
      },
      () => {
        if (runRef.current !== run) return;
        setState({ key, phase: "error" });
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [clusterId, group, version, resource, namespace, name, key, viewTick]);

  // Retarget renders loading IMMEDIATELY (before the effect runs).
  const current: ViewState = state.key === key ? state : { key, phase: "loading" };

  let body: ReactNode;
  if (current.phase === "loading") {
    body = (
      <div data-testid="object-body-loading" aria-busy="true" className="flex flex-col gap-2 p-3">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
        ))}
      </div>
    );
  } else if (current.phase === "error") {
    body = (
      <div
        data-testid="object-body-error"
        role="alert"
        className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs"
      >
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          Could not load this object. Check the cluster connection, then retry.
        </p>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            data-testid="object-body-retry"
            onClick={() => setViewTick((t) => t + 1)}
            className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  } else if (current.parsed.state === "invalid") {
    body = (
      <div
        data-testid="object-body-invalid"
        role="alert"
        className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs text-err"
      >
        The object response could not be read. Open YAML to view it.
      </div>
    );
  } else if (current.parsed.state === "tooLarge") {
    body = (
      <div
        data-testid="object-body-toolarge"
        role="status"
        className="m-3 rounded border border-border bg-panel px-3 py-3 text-xs text-muted"
      >
        This object is too large to display here. Open YAML to view it.
      </div>
    );
  } else {
    const { meta, masked, jsonText, sections, generic } = current.parsed;
    const shownLabels = meta.labels.slice(0, 3);
    const moreLabels = meta.labels.length - shownLabels.length;
    const annotations = meta.annotations.filter((a) => a.key !== LAST_APPLIED);
    const shownAnnotations = annotations.slice(0, 2);
    const moreAnnotations = annotations.length - shownAnnotations.length;
    // Controlled By: the CONTROLLER owner only (ui-ux §5.2 item 8).
    const controller = meta.ownerReferences.find((o) => o.controller);
    const controllerGvr =
      controller !== undefined ? (resolveOwner?.(controller.apiVersion, controller.kind) ?? null) : null;
    body = (
      <>
        <div data-testid="object-body-overview" className="border-b border-border px-3 py-2 text-xs">
          <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Metadata</h3>
          <MetaRow label="Created" value={createdText(meta.createdAt)} />
          {meta.deletedAt !== null && <MetaRow label="Deleted" testId="object-body-deleted" value={meta.deletedAt} warn />}
          <MetaRow label="Name" testId="object-body-name" value={meta.name} />
          {meta.namespace !== null && <MetaRow label="Namespace" testId="object-body-namespace" value={meta.namespace} />}
          <div className="flex gap-2 py-0.5">
            <span className="w-28 shrink-0 text-muted">Labels</span>
            <span data-testid="object-body-labels" className="flex min-w-0 flex-wrap items-center gap-1">
              {meta.labels.length === 0 && <span className="text-fg">—</span>}
              {shownLabels.map((l, i) => (
                <span
                  key={`${l.key}-${i}`}
                  data-testid="object-body-label"
                  className="mono max-w-full truncate rounded border border-border bg-panel px-1.5 py-0.5 text-xs text-fg"
                >
                  {l.key}={l.value}
                </span>
              ))}
              {moreLabels > 0 && (
                <span data-testid="object-body-labels-more" className="text-muted">
                  +{moreLabels} more
                </span>
              )}
            </span>
          </div>
          {/* CS-21-2d: Annotations — first 2 chips, last-applied excluded. */}
          <div className="flex gap-2 py-0.5">
            <span className="w-28 shrink-0 text-muted">Annotations</span>
            <span data-testid="object-body-annotations" className="flex min-w-0 flex-wrap items-center gap-1">
              {annotations.length === 0 && <span className="text-fg">—</span>}
              {shownAnnotations.map((a, i) => (
                <span key={`${a.key}-${i}`} data-testid="object-body-annotation" className={CHIP_CLASS}>
                  {a.key}={a.value}
                </span>
              ))}
              {moreAnnotations > 0 && (
                <span data-testid="object-body-annotations-more" className="text-muted">
                  +{moreAnnotations} more
                </span>
              )}
            </span>
          </div>
          {/* CS-21-2d: Finalizers — chips or em dash. */}
          <div className="flex gap-2 py-0.5">
            <span className="w-28 shrink-0 text-muted">Finalizers</span>
            <span data-testid="object-body-finalizers" className="flex min-w-0 flex-wrap items-center gap-1">
              {meta.finalizers.length === 0 && <span className="text-fg">—</span>}
              {meta.finalizers.map((f, i) => (
                <span key={`${f}-${i}`} data-testid="object-body-finalizer" className={CHIP_CLASS}>
                  {f}
                </span>
              ))}
            </span>
          </div>
          {/* CS-21-2d: Controlled By — button when the owner kind is served
              (click => registry view.showResource via onShowResource), plain
              text otherwise; absent without a controller owner. */}
          {controller !== undefined && (
            <div className="flex gap-2 py-0.5">
              <span className="w-28 shrink-0 text-muted">Controlled By</span>
              {controllerGvr !== null && onShowResource !== undefined ? (
                <button
                  type="button"
                  data-testid="object-body-controlledby"
                  onClick={() =>
                    onShowResource({
                      gvr: controllerGvr.gvr,
                      namespace: controllerGvr.namespaced ? (meta.namespace ?? "*") : "*",
                      select: controller.name,
                    })
                  }
                  className="mono min-w-0 break-all text-left text-accent hover:underline"
                >
                  {controller.kind} {controller.name}
                </button>
              ) : (
                <span data-testid="object-body-controlledby-text" className="mono min-w-0 break-all text-fg">
                  {controller.kind} {controller.name}
                </span>
              )}
            </div>
          )}
          {/* CS-21-2d: UID fold — closed by default; UID only (OQ-m: the
              backend strips resourceVersion/managedFields). */}
          {meta.uid !== null && (
            <details data-testid="object-body-ids" className="py-0.5">
              <summary className="cursor-pointer text-muted">IDs</summary>
              <MetaRow label="UID" testId="object-body-uid" value={meta.uid} />
            </details>
          )}
        </div>
        {/* CS-21-2d: kind sections between Overview and JSON. */}
        {sections.map((s) => (
          <div key={s.id} data-testid={`object-body-section-${s.id}`} className="border-b border-border px-3 py-2 text-xs">
            <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">{s.title}</h3>
            {s.rows.map((r, i) =>
              r.chips !== undefined ? (
                <div key={`${r.label}-${i}`} className="flex gap-2 py-0.5">
                  <span className="w-28 shrink-0 text-muted">{r.label}</span>
                  <span className="flex min-w-0 flex-wrap items-center gap-1">
                    {r.chips.length === 0 && <span className="text-fg">—</span>}
                    {r.chips.map((c, j) => (
                      <span key={`${c}-${j}`} data-testid="object-body-chip" className={CHIP_CLASS}>
                        {c}
                      </span>
                    ))}
                  </span>
                </div>
              ) : (
                <MetaRow key={`${r.label}-${i}`} label={r.label} value={r.value ?? "—"} />
              ),
            )}
            {s.notice !== undefined && (
              <p data-testid="object-body-section-notice" className="pt-1 text-muted">
                {s.notice}
              </p>
            )}
          </div>
        ))}
        {/* CS-21-2d: generic kinds — conditions chips + spec/status trees. */}
        {generic.conditions.length > 0 && (
          <div className="border-b border-border px-3 py-2 text-xs">
            <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Conditions</h3>
            <span data-testid="object-body-conditions" className="flex min-w-0 flex-wrap items-center gap-1">
              {generic.conditions.map((c, i) => (
                <span key={`${c}-${i}`} data-testid="object-body-chip" className={CHIP_CLASS}>
                  {c}
                </span>
              ))}
            </span>
          </div>
        )}
        {generic.spec !== null && <TreeSection title="Spec" testId="object-body-tree-spec" tree={generic.spec} />}
        {generic.status !== null && <TreeSection title="Status" testId="object-body-tree-status" tree={generic.status} />}
        {masked && (
          <p data-testid="object-body-masked" className="border-b border-border px-3 py-2 text-xs text-muted">
            Secret values are hidden
          </p>
        )}
        {/* CS-24 24-2 (OQ-24-22): ConfigMap/Secret data sections — additive,
            gated by the optional `configData` bundle, ONLY for these two
            kinds, before the raw JSON block. The CS-21 chip sections above
            are unchanged. Absent bundle ⇒ nothing renders, no extra calls. */}
        {configData !== undefined && resource === "configmaps" && (
          <ConfigMapSection
            clusterId={clusterId}
            target={target}
            loadData={configData.loadConfigMapData}
            copy={configData.copy}
            refreshToken={refreshToken}
            stale={stale}
          />
        )}
        {configData !== undefined && resource === "secrets" && (
          <SecretSection
            clusterId={clusterId}
            target={target}
            loadKeys={configData.loadSecretKeys}
            revealSecret={configData.revealSecret}
            copy={configData.copy}
            refreshToken={refreshToken}
            stale={stale}
          />
        )}
        <div className="px-3 py-2">
          <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">JSON</h3>
          <pre data-testid="object-body-json" className="mono whitespace-pre-wrap break-all text-xs text-fg">
            {jsonText}
          </pre>
        </div>
      </>
    );
  }

  return (
    <div data-testid="object-body" className="flex flex-col">
      {body}
      {/* Events always load — a failing/too-large view never blocks them. */}
      <ObjectEvents clusterId={clusterId} target={target} loadEvents={loadEvents} />
    </div>
  );
}
