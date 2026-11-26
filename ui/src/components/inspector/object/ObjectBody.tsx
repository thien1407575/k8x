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
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { ObjectView } from "../../../lib/api";
import type { ResourceRef } from "../../../lib/bindings";
import { copyText } from "../../../lib/clipboard";
import { ageText } from "../../../lib/inspect/events";
import {
  sanitizeStripped,
  type ObjectSection,
  type SectionRow,
  type TreeNode,
  type TreeResult,
} from "../../../lib/inspect/objectSections";
import { parseObjectView, type ParsedObjectView } from "../../../lib/inspect/objectView";
import {
  CAP_REACHED_REASON,
  capReached,
  findServiceForward,
  localhostAddress,
  serviceEndedLabel,
  serviceErrorHeading,
  serviceErrorText,
  serviceForwardModel,
  type EndedServiceForward,
  type ServiceForwardController,
} from "../../../lib/portForward/service";
import Icon from "../../icons/Icon";
import IconButton from "../../icons/IconButton";
import type { ConfigDataLoaders } from "../../../lib/configData/types";
import type { SectionState } from "../../../lib/inspect/sectionState";
import InspectorSection from "../frame/InspectorSection";
import ConfigMapSection from "./ConfigMapSection";
import SecretSection from "./SecretSection";
import ServicePortPopover, { servicePortDescription, type ServicePortChoice } from "../../portForward/ServicePortPopover";
import ObjectEvents, { type LoadObjectEvents } from "./ObjectEvents";
import ServiceEndpointsSection from "./ServiceEndpointsSection";

export type LoadObjectView = (clusterId: string, target: ResourceRef) => Promise<ObjectView>;

/** CS-34-1c: what the framed body tells the inspector about its view load. */
export type ObjectBodyStatus = {
  phase: "loading" | "error" | "ok" | "deleted";
  /** Pretty JSON of the loaded object (`ok`/`deleted` with a readable document), else null. */
  jsonText: string | null;
  /** Time of the last successful load (`deleted` only). */
  lastSeen: Date | null;
};

/** CS-34-1c (additive): render on the shared frame — sections (`metadata`, the
 *  kind section `ports`/`data`, `events`, `json`) in `InspectorSection`s, the
 *  header Refresh via `refreshToken`, and a 404 after a successful load =
 *  deleted (last snapshot kept, Secret data dropped). Absent = today's body. */
export type ObjectBodyFrame = {
  sections: SectionState;
  onStatus: (s: ObjectBodyStatus) => void;
  /** CS-34-3: false => a deleted object shows "Last snapshot not kept" instead of the
   *  last snapshot (always false for Secrets). Default true. */
  keepSnapshot?: boolean;
  /** CS-46: show ONE tab's part of the body. All parts stay mounted (the others are
   *  `hidden`), so switching tabs never reloads (one load per target). Absent = today's layout. */
  part?: "overview" | "events" | "yaml";
};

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
  /** CS-25-2: Service port-forward wiring (App-owned); absent ⇒ the Service
   *  section stays read-only exactly as in 21-2d. See `lib/portForward/service.ts`. */
  serviceForward?: ServiceForwardController;
  /** CS-34-1c: frame mode (see `ObjectBodyFrame`). */
  frame?: ObjectBodyFrame;
  /** CS-34-5b: `inspector.serviceEndpoints` — frame mode, Services only; default true. */
  serviceEndpoints?: boolean;
};

/** View state tagged with the target key it belongs to (see ObjectEvents). */
type ViewState =
  | { key: string; phase: "loading" }
  | { key: string; phase: "error" }
  | { key: string; phase: "ok"; parsed: ParsedObjectView }
  | { key: string; phase: "deleted"; parsed: ParsedObjectView; at: number };

/** NotFound = `IpcError` k8s with code 404 (design.md §34-1b). */
function isNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { kind?: unknown; code?: unknown };
  return e.kind === "k8s" && e.code === 404;
}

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
        className={`mono min-w-0 [overflow-wrap:anywhere] ${warn ? "text-warn" : "text-fg"}`}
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
            <span className="mono min-w-0 [overflow-wrap:anywhere] text-fg">{n.value}</span>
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

/** The kv/chip rows of a kind section (CS-21-2d markup, unchanged). */
function SectionRows({ rows }: { rows: readonly SectionRow[] }) {
  return (
    <>
      {rows.map((r, i) =>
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
    </>
  );
}

/** One kind section (CS-21-2d): header + rows + optional notice. */
function KindSection({ section }: { section: ObjectSection }) {
  return (
    <div data-testid={`object-body-section-${section.id}`} className="border-b border-border px-3 py-2 text-xs">
      <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">{section.title}</h3>
      <SectionRows rows={section.rows} />
      {section.notice !== undefined && (
        <p data-testid="object-body-section-notice" className="pt-1 text-muted">
          {section.notice}
        </p>
      )}
    </div>
  );
}

/** CS-25-2: attribute-safe text — sanitized, `<`/`>` stripped (the frozen
 *  innerHTML pin forbids literal markup in attributes), capped. */
function attrText(raw: string): string {
  const s = sanitizeStripped(raw).replaceAll("<", "").replaceAll(">", "");
  return s.length > 128 ? s.slice(0, 128) : s;
}


/**
 * CS-25-2 (Zone C) — the Service section WITH forward wiring (ui-ux.md of
 * openspec/changes/cs-25-service-port-forward). The port description is ONE
 * button per row (click ⇒ popover); the header "Port-forward" button opens
 * the same popover with a port picker. Active rows show `localhost:NNNN` +
 * Copy + Stop; ended rows show the reason + Restart + Dismiss. Disabled
 * rows carry `aria-disabled` + the visible reason (`aria-describedby`).
 * IPC lives in the controller (App wiring) — never here. All cluster text
 * renders as React text nodes; the model comes from the already loaded
 * object (no extra fetch).
 */
function ServiceForwardSection({
  section,
  jsonText,
  serviceName,
  namespace,
  controller,
  columns = false,
}: {
  section: ObjectSection;
  jsonText: string;
  serviceName: string;
  namespace: string;
  controller: ServiceForwardController;
  /** CS-34-1c: inside the frame's Ports section — name | port | target | action
   *  columns instead of one description button per row. Behaviour unchanged. */
  columns?: boolean;
}): ReactElement {
  // The parsed document is re-read from the pretty JSON the body already
  // holds (parseObjectView keeps no raw doc); a parse failure falls back to
  // the read-only 21-2d section.
  const model = useMemo(() => {
    try {
      return serviceForwardModel(JSON.parse(jsonText));
    } catch {
      return null;
    }
  }, [jsonText]);

  const [popover, setPopover] = useState<{ preselected: number | null; seq: number } | null>(null);
  const popoverSeq = useRef(0);
  const focusBackRef = useRef<HTMLElement | null>(null);
  const [startingPort, setStartingPort] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ port: number; err: unknown } | null>(null);
  const [copiedPort, setCopiedPort] = useState<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const activeServiceCount = controller.forwards.filter(
    (f) => f.namespace === namespace && f.service === serviceName,
  ).length;
  const endedServiceCount = controller.ended.filter(
    (e) => e.namespace === namespace && e.service === serviceName,
  ).length;
  const prevCountsRef = useRef({ active: activeServiceCount, ended: endedServiceCount });

  // Polite live region (ui-ux §6 requirement 2): started / ended.
  useEffect(() => {
    const prev = prevCountsRef.current;
    if (activeServiceCount > prev.active) setAnnouncement(`Port forward started for ${serviceName}`);
    else if (activeServiceCount < prev.active || endedServiceCount > prev.ended) {
      setAnnouncement(`Port forward ended for ${serviceName}`);
    }
    prevCountsRef.current = { active: activeServiceCount, ended: endedServiceCount };
  }, [activeServiceCount, endedServiceCount, serviceName]);

  // Clear the copy-feedback timer on unmount (the panel closes freely).
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (model === null) return <KindSection section={section} />;

  const cap = capReached(controller.forwards);
  const forwardable = model.ports.filter((p) => p.reason === null);
  const headerDisabled =
    model.blockedReason !== null || forwardable.length === 0 || cap || !controller.connected;
  const notice = cap
    ? CAP_REACHED_REASON
    : (model.blockedReason ??
      (!controller.connected
        ? "Cluster is not connected"
        : model.ports.length === 0
          ? "No ports declared"
          : null));

  const openPopover = (preselected: number | null, trigger: HTMLElement): void => {
    focusBackRef.current = trigger;
    popoverSeq.current += 1;
    setPopover({ preselected, seq: popoverSeq.current });
  };
  const closePopover = (): void => {
    setPopover(null);
    const back = focusBackRef.current;
    if (back !== null && back.isConnected) back.focus();
  };

  /** Popover Start: the controller owns the IPC; success closes, a typed
   *  rejection propagates back to the popover's error frame. */
  const startFromPopover = async (choice: ServicePortChoice): Promise<void> => {
    setRowError(null);
    await controller.start({
      namespace,
      service: serviceName,
      servicePort: choice.servicePort,
      localPort: choice.localPort,
    });
    closePopover();
  };

  /** Restart re-sends the original request (re-resolves); on success the
   *  ended row is dismissed, on failure the error shows under the rows. */
  const restart = (e: EndedServiceForward): void => {
    setStartingPort(e.servicePort);
    setRowError(null);
    void controller
      .start({ namespace: e.namespace, service: e.service, servicePort: e.servicePort, localPort: e.localPort })
      .then(
        () => {
          setStartingPort(null);
          controller.dismiss(e.forwardId);
        },
        (err: unknown) => {
          setStartingPort(null);
          setRowError({ port: e.servicePort, err });
        },
      );
  };

  const copyAddress = (port: number, localPort: number): void => {
    // The ONLY clipboard value is built from the numeric local port
    // (OQ-25-18: copy what the row displays) — never cluster text.
    void copyText(localhostAddress(localPort)).then(
      () => {
        setCopiedPort(port);
        if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedPort(null);
        }, 1500);
      },
      () => undefined,
    );
  };

  const endedFor = (port: number): EndedServiceForward | undefined => {
    let found: EndedServiceForward | undefined;
    for (const e of controller.ended) {
      if (e.namespace === namespace && e.service === serviceName && e.servicePort === port) found = e;
    }
    return found;
  };

  // Keep the 21-2d row order: rows before the first Port row, the port
  // block, then the rows after the last Port row.
  let firstPort = -1;
  let lastPort = -1;
  section.rows.forEach((r, i) => {
    if (r.label !== "Port") return;
    if (firstPort === -1) firstPort = i;
    lastPort = i;
  });
  const preRows = firstPort === -1 ? section.rows : section.rows.slice(0, firstPort);
  const postRows = lastPort === -1 ? [] : section.rows.slice(lastPort + 1);

  /** Reason / Starting / active address + Copy + Stop / ended + Restart + Dismiss
   *  — identical in both layouts (follows the row's forward button). */
  const rowTail = (
    p: (typeof model.ports)[number],
    forward: ReturnType<typeof findServiceForward>,
    ended: EndedServiceForward | undefined,
    rowDisabled: boolean,
    reason: string | null,
    reasonId: string,
  ): ReactElement => (
    <>
      {rowDisabled && reason !== null && (
        <span id={reasonId} className="text-muted">
          {reason}
        </span>
      )}
      {startingPort === p.port && <span className="text-muted">Starting…</span>}
      {forward !== undefined && (
        <>
          <span data-testid="service-port-address" className="mono rounded border border-border bg-panel px-1.5 py-0.5 text-fg">
            {localhostAddress(forward.localPort)}
          </span>
          <IconButton
            icon={copiedPort === p.port ? "check" : "copy"}
            label={copiedPort === p.port ? "Copied" : "Copy"}
            onClick={() => copyAddress(p.port, forward.localPort)}
          />
          <IconButton icon="stop" label="Stop" onClick={() => controller.stop(forward.forwardId)} />
        </>
      )}
      {ended !== undefined && (
        <>
          <span className="text-warn">{serviceEndedLabel(ended.reason)}</span>
          <IconButton
            icon="restart"
            label="Restart"
            disabled={ended.reason.kind === "clusterDisconnected" && !controller.connected}
            onClick={() => restart(ended)}
          />
          <IconButton icon="close" label="Dismiss" onClick={() => controller.dismiss(ended.forwardId)} />
        </>
      )}
    </>
  );

  const rowErrorEl = rowError !== null && (
    <div role="alert" className="rounded border border-err/40 bg-err/10 p-2">
      <p className="break-words font-medium text-fg">{serviceErrorHeading(rowError.err, serviceName)}</p>
      <p className="mt-1 break-words text-muted">{serviceErrorText(rowError.err)}</p>
    </div>
  );

  const popoverEl = (
    <>
      {popover !== null && forwardable.length > 0 && (
        <ServicePortPopover
          key={popover.seq}
          namespace={namespace}
          service={serviceName}
          ports={forwardable}
          preselected={popover.preselected}
          forwards={controller.forwards}
          onStart={startFromPopover}
          onCancel={closePopover}
        />
      )}
      {/* Polite started/ended announcement (ui-ux §6 requirement 2). */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );

  if (columns) {
    const grid = "grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)_auto] items-center gap-x-2";
    return (
      <div data-testid="object-body-section-service" className="text-xs">
        <div className="flex items-center justify-end gap-2 pb-1">
          <IconButton
            icon="port-forward"
            label="Port-forward"
            text="Port-forward"
            data-testid="service-forward-header"
            aria-disabled={headerDisabled ? "true" : undefined}
            aria-describedby={headerDisabled && notice !== null ? "service-forward-notice" : undefined}
            onClick={headerDisabled ? undefined : (e) => openPopover(null, e.currentTarget)}
          />
        </div>
        <SectionRows rows={preRows} />
        {model.ports.length === 0 ? (
          notice !== "No ports declared" && <p className="py-0.5 text-fg">No ports declared</p>
        ) : (
          <div role="table" aria-label="Service ports" className="mt-1 flex flex-col">
            <div role="row" className={`${grid} border-b border-border pb-1 text-muted`}>
              {["Name", "Port", "Target", "Action"].map((h) => (
                <span key={h} role="columnheader" className="text-left font-medium">
                  {h}
                </span>
              ))}
            </div>
            {model.ports.map((p) => {
              const forward = findServiceForward(controller.forwards, namespace, serviceName, p.port);
              const ended = forward === undefined ? endedFor(p.port) : undefined;
              const rowDisabled = p.reason !== null || cap || !controller.connected || startingPort === p.port;
              const reason =
                p.reason ?? (cap ? CAP_REACHED_REASON : !controller.connected ? "Cluster is not connected" : null);
              const reasonId = `service-port-reason-${p.port}`;
              return (
                <div key={p.port} role="row" data-testid="service-port-row" className={`${grid} border-b border-border py-1 last:border-b-0`}>
                  <span role="cell" className="mono min-w-0 truncate">
                    {p.name !== null ? sanitizeStripped(p.name) : "—"}
                  </span>
                  <span role="cell" className="mono">
                    {p.port}/{sanitizeStripped(p.protocol)}
                  </span>
                  <span role="cell" className="mono min-w-0 truncate">
                    {p.targetPort !== null ? sanitizeStripped(String(p.targetPort)) : "—"}
                  </span>
                  <div role="cell" className="flex flex-wrap items-center gap-2">
                    <IconButton
                      icon="port-forward"
                      label={`Forward port ${p.port}/${attrText(p.protocol)} of Service ${attrText(serviceName)}`}
                      text="Port-forward"
                      aria-disabled={rowDisabled ? "true" : undefined}
                      aria-describedby={rowDisabled && reason !== null ? reasonId : undefined}
                      onClick={rowDisabled ? undefined : (e) => openPopover(p.port, e.currentTarget)}
                    />
                    {rowTail(p, forward, ended, rowDisabled, reason, reasonId)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {rowErrorEl}
        <SectionRows rows={postRows} />
        {notice !== null && (
          <p id="service-forward-notice" data-testid="object-body-section-notice" className="pt-1 text-muted">
            {notice}
          </p>
        )}
        {popoverEl}
      </div>
    );
  }

  return (
    <div data-testid="object-body-section-service" className="border-b border-border px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2 pb-1">
        <h3 className="text-xs font-medium uppercase tracking-wide text-faint">{section.title}</h3>
        <IconButton
          icon="port-forward"
          label="Port-forward"
          text="Port-forward"
          data-testid="service-forward-header"
          aria-disabled={headerDisabled ? "true" : undefined}
          aria-describedby={headerDisabled && notice !== null ? "service-forward-notice" : undefined}
          onClick={headerDisabled ? undefined : (e) => openPopover(null, e.currentTarget)}
        />
      </div>
      <SectionRows rows={preRows} />
      <div className="flex gap-2 py-0.5">
        <span className="w-28 shrink-0 text-muted">Port</span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {model.ports.length === 0 && <span className="text-fg">No ports declared</span>}
          {model.ports.map((p) => {
            const forward = findServiceForward(controller.forwards, namespace, serviceName, p.port);
            const ended = forward === undefined ? endedFor(p.port) : undefined;
            const rowDisabled = p.reason !== null || cap || !controller.connected || startingPort === p.port;
            const reason =
              p.reason ?? (cap ? CAP_REACHED_REASON : !controller.connected ? "Cluster is not connected" : null);
            const reasonId = `service-port-reason-${p.port}`;
            return (
              <div key={p.port} data-testid="service-port-row" className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-label={`Forward port ${p.port}/${attrText(p.protocol)} of Service ${attrText(serviceName)}`}
                  aria-disabled={rowDisabled ? "true" : undefined}
                  aria-describedby={rowDisabled && reason !== null ? reasonId : undefined}
                  onClick={rowDisabled ? undefined : (e) => openPopover(p.port, e.currentTarget)}
                  title={servicePortDescription(p)}
                  className={`mono min-w-0 truncate text-left ${
                    rowDisabled ? "cursor-default text-muted" : "text-fg hover:text-accent"
                  }`}
                >
                  {servicePortDescription(p)}
                </button>
                {rowTail(p, forward, ended, rowDisabled, reason, reasonId)}
              </div>
            );
          })}
          {rowErrorEl}
        </div>
      </div>
      <SectionRows rows={postRows} />
      {notice !== null && (
        <p id="service-forward-notice" data-testid="object-body-section-notice" className="pt-1 text-muted">
          {notice}
        </p>
      )}
      {popoverEl}
    </div>
  );
}

export default function ObjectBody({ clusterId, target, loadView, loadEvents, resolveOwner, onShowResource, serviceForward, configData, stale, refreshToken, frame, serviceEndpoints = true }: ObjectBodyProps) {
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
  // CS-34-1c (frame mode only): the last successful load, the refresh token the
  // previous run saw, and the status sink. A header Refresh reloads the view
  // WITHOUT flashing the skeleton; a 404 after a success = deleted.
  const framed = frame !== undefined;
  const frameRefresh = framed ? (refreshToken ?? 0) : 0;
  const lastOkRef = useRef<{ key: string; parsed: ParsedObjectView; at: number } | null>(null);
  const lastTokenRef = useRef(frameRefresh);
  const onStatusRef = useRef(frame?.onStatus);
  onStatusRef.current = frame?.onStatus;

  useEffect(() => {
    const run = ++runRef.current;
    const ref: ResourceRef = { group, version, resource, namespace, name };
    const refreshed = lastTokenRef.current !== frameRefresh;
    lastTokenRef.current = frameRefresh;
    const keepShown = framed && refreshed && lastOkRef.current?.key === key;
    if (!keepShown) setState({ key, phase: "loading" });
    loadRef.current(clusterId, ref).then(
      (v) => {
        if (runRef.current !== run) return;
        const parsed = parseObjectView(v);
        if (framed) lastOkRef.current = { key, parsed, at: Date.now() };
        setState({ key, phase: "ok", parsed });
      },
      (err: unknown) => {
        if (runRef.current !== run) return;
        const last = lastOkRef.current;
        if (framed && last !== null && last.key === key && isNotFound(err)) {
          setState({ key, phase: "deleted", parsed: last.parsed, at: last.at });
        } else {
          setState({ key, phase: "error" });
        }
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [clusterId, group, version, resource, namespace, name, key, viewTick, framed, frameRefresh]);

  // Retarget renders loading IMMEDIATELY (before the effect runs).
  const current: ViewState = state.key === key ? state : { key, phase: "loading" };

  const statusParsed = current.phase === "ok" || current.phase === "deleted" ? current.parsed : null;
  const statusAt = current.phase === "deleted" ? current.at : 0;
  const statusPhase = current.phase;
  // Layout effect: the inspector header/summary/jump bar update in the same
  // commit as the body, never a frame later.
  useLayoutEffect(() => {
    onStatusRef.current?.({
      phase: statusPhase,
      jsonText: statusParsed !== null && statusParsed.state === "ok" ? statusParsed.jsonText : null,
      lastSeen: statusPhase === "deleted" ? new Date(statusAt) : null,
    });
  }, [statusPhase, statusParsed, statusAt]);

  // Frame mode: Events live in their own collapsible section, rendered after
  // the body in every phase (closed = not mounted; reopening or the header
  // Refresh re-loads them).
  const snapshotDropped = frame !== undefined && current.phase === "deleted" && frame.keepSnapshot === false;
  const eventsEl =
    frame !== undefined && !snapshotDropped ? (
      <InspectorSection
        id="events"
        title="Events"
        open={frame.sections.isOpen("events")}
        onToggle={(o) => frame.sections.setOpen("events", o)}
      >
        <ObjectEvents clusterId={clusterId} target={target} loadEvents={loadEvents} embedded reloadToken={refreshToken} />
      </InspectorSection>
    ) : null;

  // Frame mode (ui-ux §2 order): `body` (kind section / states) -> Events ->
  // `bodyAfter` (Metadata, Raw JSON). Events keep ONE slot in every phase so a
  // phase change never remounts (= reloads) them.
  let bodyAfter: ReactNode = null;
  let metadataEl: ReactNode = null;
  let jsonEl: ReactNode = null;
  let body: ReactNode;
  if (snapshotDropped) {
    body = (
      <p data-testid="object-body-dropped" className="px-3 py-3 text-xs text-muted">
        Last snapshot not kept
      </p>
    );
  } else if (current.phase === "loading") {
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
    const overviewEl = (
        <div data-testid="object-body-overview" className={framed ? "text-xs" : "border-b border-border px-3 py-2 text-xs"}>
          {!framed && <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Metadata</h3>}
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
                  className="mono min-w-0 [overflow-wrap:anywhere] text-left text-accent hover:underline"
                >
                  {controller.kind} {controller.name}
                </button>
              ) : (
                <span data-testid="object-body-controlledby-text" className="mono min-w-0 [overflow-wrap:anywhere] text-fg">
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
    );
    // CS-21-2d: kind sections between Overview and JSON. CS-25-2: the Service
    // section gains forward wiring when the controller is given (CS-34-1c:
    // as columns inside the frame's Ports section).
    const kindEl = sections.map((s) =>
      s.id === "service" && serviceForward !== undefined ? (
        <ServiceForwardSection
          key={s.id}
          section={s}
          jsonText={jsonText}
          serviceName={meta.name}
          namespace={namespace ?? meta.namespace ?? ""}
          controller={serviceForward}
          columns={framed}
        />
      ) : (
        <KindSection key={s.id} section={s} />
      ),
    );
    const serviceSection = sections.find((s) => s.id === "service");
    const genericEl = (
      <>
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
      </>
    );
    // CS-24 24-2 (OQ-24-22): ConfigMap/Secret data sections — additive, gated
    // by the optional `configData` bundle, ONLY for these two kinds, before the
    // raw JSON block. The CS-21 chip sections are unchanged. Absent bundle ⇒
    // nothing renders, no extra calls. CS-34-1c: `embedded` inside the frame; a
    // deleted Secret drops its Data section (unmount = every value re-masked).
    const deletedNow = current.phase === "deleted";
    const configEl = (
      <>
        {configData !== undefined && resource === "configmaps" && (
          <ConfigMapSection
            clusterId={clusterId}
            target={target}
            loadData={configData.loadConfigMapData}
            copy={configData.copy}
            refreshToken={refreshToken}
            stale={stale}
            embedded={framed}
          />
        )}
        {configData !== undefined && resource === "secrets" && !(framed && deletedNow) && (
          <SecretSection
            clusterId={clusterId}
            target={target}
            loadKeys={configData.loadSecretKeys}
            revealSecret={configData.revealSecret}
            copy={configData.copy}
            refreshToken={refreshToken}
            stale={stale}
            embedded={framed}
          />
        )}
      </>
    );
    if (frame === undefined) {
      body = (
        <>
          {overviewEl}
          {kindEl}
          {genericEl}
          {configEl}
          <div className="px-3 py-2">
            <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">JSON</h3>
            <pre data-testid="object-body-json" className="mono whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-fg">
              {jsonText}
            </pre>
          </div>
        </>
      );
    } else {
      // Frame mode (ui-ux §2 order): kind section (Ports / Data) -> Events ->
      // Metadata -> Raw JSON.
      const { isOpen, setOpen } = frame.sections;
      const section = (id: string, title: string, children: ReactNode): ReactElement => (
        <InspectorSection id={id} title={title} open={isOpen(id)} onToggle={(o) => setOpen(id, o)}>
          {children}
        </InspectorSection>
      );
      const portsSlot = resource === "services" && serviceSection !== undefined;
      // Live data: not shown for a deleted snapshot.
      const endpointsSlot = resource === "services" && serviceEndpoints && !deletedNow;
      const dataSlot =
        configData !== undefined && (resource === "configmaps" || (resource === "secrets" && !deletedNow));
      body = (
        <>
          {portsSlot && section("ports", "Ports", kindEl)}
          {endpointsSlot &&
            section(
              "endpoints",
              "Endpoints",
              <ServiceEndpointsSection
                clusterId={clusterId}
                namespace={namespace ?? meta.namespace ?? ""}
                service={meta.name}
                reloadToken={refreshToken}
                onShowResource={onShowResource}
              />,
            )}
          {dataSlot && section("data", "Data", configEl)}
        </>
      );
      metadataEl = section(
        "metadata",
        "Metadata",
        <>
          {overviewEl}
          {!portsSlot && kindEl}
          {genericEl}
        </>,
      );
      const jsonPre = (
        <pre data-testid="object-body-json" className="mono whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-fg">
          {jsonText}
        </pre>
      );
      // Tab mode: the YAML tab shows the JSON directly (no collapsible section).
      jsonEl = frame.part !== undefined ? <div className="px-3 py-2">{jsonPre}</div> : section("json", "Raw JSON", jsonPre);
      bodyAfter = (
        <>
          {metadataEl}
          {jsonEl}
        </>
      );
    }
  }

  // CS-46 tab parts: every part is always mounted; `hidden` (attribute) hides the others.
  if (frame?.part !== undefined) {
    const part = frame.part;
    return (
      <div data-testid="object-body" className="flex flex-col">
        <div data-part="overview" hidden={part !== "overview"}>
          {body}
          {metadataEl}
        </div>
        <div data-part="events" hidden={part !== "events"} className="px-3 py-2">
          {snapshotDropped ? null : (
            <ObjectEvents clusterId={clusterId} target={target} loadEvents={loadEvents} embedded reloadToken={refreshToken} />
          )}
        </div>
        <div data-part="yaml" hidden={part !== "yaml"}>
          {jsonEl}
        </div>
      </div>
    );
  }

  return (
    <div data-testid="object-body" className="flex flex-col">
      {body}
      {/* Events always load — a failing/too-large view never blocks them. */}
      {frame === undefined ? (
        <ObjectEvents clusterId={clusterId} target={target} loadEvents={loadEvents} />
      ) : (
        eventsEl
      )}
      {bodyAfter}
    </div>
  );
}
