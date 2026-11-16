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
 * Scope (OQ-f ruling): the pinned surface only — kind sections, Controlled
 * By, Annotations/Finalizers rows and the CRD spec/status tree are 21-2d.
 * Every cluster string is sanitized + capped by `parseObjectView` and
 * rendered as a React text node (no raw HTML, no auto-link).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ObjectView } from "../../../lib/api";
import type { ResourceRef } from "../../../lib/bindings";
import { ageText } from "../../../lib/inspect/events";
import { parseObjectView, type ParsedObjectView } from "../../../lib/inspect/objectView";
import Icon from "../../icons/Icon";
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

export default function ObjectBody({ clusterId, target, loadView, loadEvents }: ObjectBodyProps) {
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
        The object response could not be read. Open the YAML tab to view it.
      </div>
    );
  } else if (current.parsed.state === "tooLarge") {
    body = (
      <div
        data-testid="object-body-toolarge"
        role="status"
        className="m-3 rounded border border-border bg-panel px-3 py-3 text-xs text-muted"
      >
        This object is too large to display here. Open the YAML tab to view it.
      </div>
    );
  } else {
    const { meta, masked, jsonText } = current.parsed;
    const shownLabels = meta.labels.slice(0, 3);
    const moreLabels = meta.labels.length - shownLabels.length;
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
        </div>
        {masked && (
          <p data-testid="object-body-masked" className="border-b border-border px-3 py-2 text-xs text-muted">
            Secret values are hidden
          </p>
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
