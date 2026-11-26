/**
 * InspectorView (CS-08a) — body of an `inspector` activity for one pod
 * (`target = "pod/<name>"`): a read-only describe snapshot (ui-shell §5.2
 * "Inspector", UXR-30 #6 / DECISIONS #30: requests/limits/QoS/OOMKilled from
 * the kube API, labelled with source + time). Events = CS-08b-1, usage =
 * CS-17, pod spec + copy name = CS-08b-2.
 *
 * CS-34-1b (cs-34-inspector-ux design.md §34-1b): the view is built on the
 * shared `InspectorFrame` (header, summary strip, sticky jump bar, one
 * collapsible `InspectorSection` style, one set of states incl. deleted).
 * Section ids: `containers`, `events`, `environment`, `usage`, `history`,
 * `spec`, `conditions`, `metadata`. A closed section renders no body.
 *
 * Contract (openspec/changes/cs-08a-row-keys-describe/design.md
 * §InspectorView — frozen testids/labels, test `InspectorView.test.tsx`):
 * - root: `data-testid="inspector-view"`, `role="region"`,
 *   `aria-label="Inspector · pod/<name>"`, `tabIndex={-1}` (App focuses it
 *   for `d`) — rendered from mount in EVERY state: skeleton, error and
 *   content all live inside it (so `d` can focus it before the load ends);
 * - mount → `loadDescribe(activity.clusterId, activity.namespace, pod)`
 *   once; target not `pod/<name>` → `inspector-error` "Unsupported inspector
 *   target", no call;
 * - `inspector-skeleton` while the FIRST load is pending;
 * - error → `inspector-error` (k8s: `reason` + `hint`; other kinds:
 *   `message`) + `inspector-retry` ("Retry") → loads again;
 * - `inspector-refresh` button ("Refresh") → loads again, previous data stays
 *   visible meanwhile; disabled only in the deleted state;
 * - deleted (CS-34): a reload answering 404 AFTER a successful load shows the
 *   frame banner, keeps the snapshot dimmed + inert, disables Refresh and
 *   Shell, drops the Environment section's body (every revealed Secret value
 *   is re-masked by the unmount). A 404 on the first load is the error state;
 * - `inspector-fetched`: `Fetched <HH:MM:SS> · source: kube API`
 *   (local time of the last successful load — DECISIONS #30 labels);
 * - header chip `inspector-status`; summary strip: `inspector-qos`
 *   (`qosText`), `inspector-node`, `inspector-pod-ip`; Metadata:
 *   `inspector-controlled-by` (`<Kind>/<name>` or `—`),
 *   `inspector-service-account`;
 * - per container (`inspector-container-<name>`): header name + kind
 *   (`(init)`/`(ephemeral)` suffix), image, `stateText(state)`,
 *   `Restarts <n>`, last state when present (`Last: <stateText>`),
 *   `inspector-oom-<name>` badge text `OOMKilled` ONLY when `oomKilled`
 *   (text + icon, never colour alone — D3), resources cells
 *   `inspector-req-<name>-cpu|memory` / `inspector-lim-<name>-cpu|memory`
 *   = `quantityOf(...)` (`—` when absent, never `0`), env list
 *   `inspector-env-<name>` with one `<li>` per var: `NAME` + `envSourceText`;
 *   envFrom entries rendered as `all keys of secret <name>` /
 *   `all keys of configmap <name>` (+ ` (prefix <p>)`);
 * - `inspector-conditions` (type · status · reason), `inspector-labels`,
 *   `inspector-annotations` (`key=value`), `inspector-last-applied`
 *   `last-applied-configuration omitted (<n> bytes)` only when
 *   `lastAppliedBytes !== null`; `inspector-truncated` only when
 *   `truncated`;
 * - every cluster string through `displayText`/`envSourceText`/`stateText`
 *   (sanitized) and rendered as React text nodes — never raw HTML (ESLint-enforced);
 * - unmount while loading → no state update;
 * - CS-41: optional `peekDescribe` seeds the first render from the prefetch
 *   cache (no skeleton); the mount load still runs as a revalidation.
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Activity } from "../../lib/shell/activity";
import { describePodSpec, podEvents, podUsage, resourcePodConfigRefs, secretReveal, type PodDescribe } from "../../lib/api";
import { copyText } from "../../lib/clipboard";
import {
  displayText,
  envSourceText,
  podOfInspectorTarget,
  quantityOf,
  qosText,
  stateText,
} from "../../lib/inspect/inspect";
import { useSectionState, type SectionDef } from "../../lib/inspect/sectionState";
import { statusTone, type StatusTone } from "../PodsTable";
import Icon from "../icons/Icon";
import IconButton from "../icons/IconButton";
import { startErrorText } from "../portForward/PortForwardDialog";
import InspectorFrame, { type FrameState } from "./frame/InspectorFrame";
import { inspectorModelOf, type InspectorTabId } from "../../lib/inspect/inspectorModel";
import InspectorSection from "./frame/InspectorSection";
import { SAFE_REASON } from "../../lib/safeCluster/writeGate";
import { useSafeNudge } from "../mutation/ResourceActions";
import InspectorEvents, { type LoadEvents } from "./InspectorEvents";
import InspectorUsage, { type LoadUsage } from "./InspectorUsage";
import InspectorHistory from "./InspectorHistory";
import { cpuLimitMillis } from "../../lib/metrics/history";
import InspectorPodSpec, { type LoadPodSpec } from "./InspectorPodSpec";
import InspectorPodConfig from "./InspectorPodConfig";
import InspectorEnvironment, { type LoadPodEnvironment } from "./InspectorEnvironment";
import type { LoadPodConfigRefs, RevealSecret, ShowResource } from "../../lib/configData/types";
import { OwnerLink, podOwnerApiVersion, type OwnerResolver } from "./InspectorRelated";
import TopologyPanel from "../topology/TopologyPanel";
import type { TopologyApi } from "../../lib/topology/useTopology";
import type { ManifestView, PortForwardInfo, ResourceRef, TopoNode } from "../../lib/bindings";
import { podManifestRef, viewManifest } from "../../lib/manifest/manifest";

export type LoadDescribe = (clusterId: string, namespace: string, pod: string) => Promise<PodDescribe>;

/** CS-34-1b: open/closed control a section component renders its `InspectorSection` with. */
export type SectionControl = { open: boolean; onToggle: (open: boolean) => void };

type InspectorViewProps = {
  activity: Activity;
  loadDescribe: LoadDescribe;
  /**
   * CS-41: synchronous prefetch-cache peek, read once at mount to seed
   * `data`/`fetchedAt` (no skeleton). Omitted/null ⇒ unchanged behaviour.
   */
  peekDescribe?: (
    clusterId: string,
    namespace: string,
    pod: string,
  ) => { data: PodDescribe; fetchedAt: number } | null;
  /**
   * CS-08a `d` (design.md §InspectorView): App bumps this token for the tab
   * the key targeted; the region takes DOM focus when it changes (or on
   * mount with a token) — even while the first load is still pending.
   */
  focusToken?: number;
  /**
   * CS-08b-1 (design.md §InspectorView): Events loader for the
   * `InspectorEvents` section; absent → `podEvents` from `lib/api` (so
   * `App.tsx` needs no change). Refresh reloads describe AND events.
   */
  loadEvents?: LoadEvents;
  /**
   * CS-17 Step B (cs-17-pod-metrics design.md §"Bước B"): usage loader for
   * the `InspectorUsage` section; absent → `podUsage` from `lib/api` (so
   * `App.tsx` needs no change). Refresh reloads describe, events AND usage
   * (while the section is open); no automatic usage refresh.
   */
  loadUsage?: LoadUsage;
  /**
   * CS-08b-2 (cs-08b-2-pod-spec design.md §InspectorView): loader for the
   * `InspectorPodSpec` section; absent → `describePodSpec` from `lib/api` (so
   * `App.tsx` needs no change). Refresh reloads describe, usage, events AND
   * the pod spec.
   */
  loadPodSpec?: LoadPodSpec;
  /**
   * CS-08b-2 copy-name (UXR-16): clipboard writer used by the
   * `inspector-copy-name` button; absent → `copyText` from `lib/clipboard`.
   * Always called with the pod name parsed from `activity.target` (never a
   * cluster-provided string).
   */
  copyName?: CopyName;
  /**
   * CS-10b-2 (cs-10b-pod-exec ui-ux §1/§5): `Shell` header button opens the
   * pod-exec flow for this pod (App resolves containers, picker or direct
   * open). Absent → the button is not rendered (App passes it only while a
   * cluster is connected).
   */
  onShell?: () => void;
  /**
   * CS-34-6 (cs-34-inspector-ux design.md §34-6, additive): Logs button on
   * every container card (`inspector-container-logs-<name>`). Absent => none.
   */
  onContainerLogs?: (container: string) => void;
  /**
   * CS-34-6 (additive): Shell button per container card
   * (`inspector-container-shell-<name>`); `aria-disabled` + "Container is not
   * running" for init or non-running containers; none for ephemeral.
   */
  onContainerShell?: (container: string) => void;
  /** CS-39: the forward ICON button was clicked (main container, TCP, enabled) — opens the dialog preselected. */
  onPortForward?: (container: string, port: number) => void;
  /**
   * CS-39 (amendment): the port TEXT chip was clicked — forward to a free local
   * port (localPort 0), no dialog. Resolves when registered; rejects with an
   * IpcError (shown inline).
   */
  onPortQuickForward?: (container: string, port: number) => Promise<void>;
  /** CS-39: live forwards of this window (all kinds); used only for the active state. */
  portForwards?: ReadonlyArray<
    Pick<PortForwardInfo, "clusterId" | "namespace" | "pod" | "remotePort" | "localPort">
  >;
  /** CS-39: open the forwards list (active-state click). */
  onOpenPortForwards?: () => void;
  /**
   * CS-37 (37-3b): safe cluster ⇒ the Shell button stays visible but
   * `aria-disabled` (a click only announces); the visible reason line comes
   * with the `actions` slot (ResourceActions).
   */
  safeCluster?: boolean;
  /**
   * CS-12-2 (cs-12-mutations design §4.5 / ui-ux §2.1): an additive actions
   * slot (App passes `ResourceActions` for the pod while a cluster is
   * connected). CS-34-1b: rendered as items of the header overflow menu.
   * Absent ⇒ nothing extra is rendered.
   */
  actions?: ReactNode;
  /** CS-46: items appended to the ⋯ menu (ResourceActions frame menu part = the only Delete). */
  menuActions?: ReactNode;
  /** CS-46: bound Edit YAML action; absent => no Edit YAML button (no dead buttons). */
  onEditYaml?: () => void;
  /** CS-24 24-2: "Config & env" loader; absent => `resourcePodConfigRefs` from `lib/api`. */
  loadPodConfigRefs?: LoadPodConfigRefs;
  /** CS-34-4b: resolved Environment loader (`resourcePodEnvironment`); absent => the CS-24 "Config & env" body. */
  loadPodEnvironment?: LoadPodEnvironment;
  /** CS-24 24-2: reveal fn; absent => `secretReveal` from `lib/api`. */
  revealSecret?: RevealSecret;
  /** CS-24 24-2: "Open in inspector" => registry `view.showResource`. */
  onShowResource?: ShowResource;
  /** CS-46 46-3 (additive): resolves the Pod's controller kind to a served resource; absent => plain text. */
  resolveOwner?: OwnerResolver;
  /**
   * CS-33 (33-3b, additive): present => a Topology item in the overflow menu
   * (the pod is the root) once the describe snapshot is shown. The panel
   * mounts lazily on the first activation (zero calls before). Absent => the
   * DOM is unchanged.
   */
  topology?: {
    namespace: string;
    context: string;
    api?: TopologyApi;
    onOpenNode: (node: TopoNode) => void;
  };
  /** CS-34-1b (additive): Close X + Esc (Esc closes an open menu first). */
  onClose?: () => void;
  /** CS-34-3 type-only stubs (no behaviour yet): `inspector.podLayout`; default "sections". */
  layout?: "sections" | "tabs";
  /** CS-34-3: `inspector.rememberCollapsed`; default true. */
  rememberSections?: boolean;
  /** CS-34-3: `inspector.sectionShortcuts`; default false. */
  sectionShortcuts?: boolean;
  /** CS-34-3: `inspector.keepDeletedSnapshot`; default true. */
  keepDeletedSnapshot?: boolean;
  /** CS-34-3: `inspector.podRawJson`; default false. */
  rawJson?: boolean;
  /** CS-34-3: Raw JSON loader (same as the YAML tab's); absent => `viewManifest`. */
  loadManifest?: (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
};

/** CS-34-3: default Raw JSON loader (the YAML tab's `viewManifest`). */
const defaultLoadManifest = (clusterId: string, target: ResourceRef): Promise<ManifestView> =>
  viewManifest(clusterId, { ...target, namespace: target.namespace ?? null });

/** CS-08b-2: clipboard writer (resolves when written, rejects on failure). */
export type CopyName = (text: string) => Promise<void>;

/** Local 24 h `HH:MM:SS` of the last successful load (DECISIONS #30). */
function clockTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * Error frame text (ui-ux S5/S6): `k8s` → `reason — hint` (static tokens
 * from `map_kube_error`, never the apiserver body); every other kind →
 * `message` verbatim; anything unrecognised → a static fallback.
 */
export function errorText(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const e = err as { kind?: unknown; reason?: unknown; hint?: unknown; message?: unknown };
    if (e.kind === "k8s") {
      const reason = typeof e.reason === "string" ? e.reason : "Error";
      const hint = typeof e.hint === "string" ? e.hint : "";
      return hint === "" ? reason : `${reason} — ${hint}`;
    }
    if (typeof e.message === "string") return e.message;
  }
  return "Unexpected error";
}

/** CS-34-1b: NotFound = `IpcError` k8s with code 404 (design.md §34-1b). */
function isNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { kind?: unknown; code?: unknown };
  return e.kind === "k8s" && e.code === 404;
}

/** Status value colour (D3: the text itself always carries the state). */
const STATUS_CLASS: Record<StatusTone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  err: "text-err",
  info: "text-info",
  muted: "text-muted",
};

const MENU_ITEM = "rounded px-2 py-1 text-left text-fg hover:bg-panel2";

/** S5/S6/S7 — one error frame for every failure, with Retry. */
function ErrorFrame({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div
      data-testid="inspector-error"
      role="alert"
      className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs"
    >
      <p className="flex items-center gap-1 font-medium text-err">
        <Icon name="warning" className="shrink-0" />
        {displayText(text)}
      </p>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          data-testid="inspector-retry"
          onClick={onRetry}
          className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
        >
          Retry
        </button>
      </div>
    </div>
  );
}

/**
 * CS-34-3: Pod Raw JSON body — loads the pod manifest (same loader as the YAML
 * tab) when it mounts (= the section opens) and again on every Refresh
 * (`reloadToken`); the previous text stays visible while reloading. A failure
 * is an alert inside the section, never the pod error frame.
 */
function PodRawJson({
  clusterId,
  namespace,
  pod,
  loadManifest,
  reloadToken,
}: {
  clusterId: string;
  namespace: string;
  pod: string | null;
  loadManifest: (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
  reloadToken: number;
}) {
  const [state, setState] = useState<{ text: string } | { error: unknown } | null>(null);
  const loadRef = useRef(loadManifest);
  loadRef.current = loadManifest;

  useEffect(() => {
    if (pod === null) return;
    let alive = true;
    loadRef.current(clusterId, podManifestRef(namespace, pod)).then(
      (v) => {
        if (alive) setState({ text: v.text });
      },
      (err: unknown) => {
        if (alive) setState({ error: err });
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, pod, reloadToken]);

  if (state === null) {
    return (
      <p role="status" className="text-muted">
        Loading…
      </p>
    );
  }
  if ("error" in state) {
    return (
      <p role="alert" className="flex items-center gap-1 text-err">
        <Icon name="warning" className="shrink-0" />
        {displayText(errorText(state.error))}
      </p>
    );
  }
  return (
    <pre data-testid="inspector-raw-json" className="mono whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-fg">
      {state.text}
    </pre>
  );
}

/** One `label value` pair of the summary strip. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex gap-1">
      <span className="text-muted">{label}</span>
      {children}
    </span>
  );
}

/** CS-46 §5: identity of the shown pod. State of one object never survives a change of it
 *  (the CS-41 `seed` is read at mount of the keyed child, so per identity). */
export default function InspectorView(props: InspectorViewProps) {
  const a = props.activity;
  return <InspectorViewInner key={`${a.clusterId}|${a.namespace}|${a.target}`} {...props} />;
}

const TAB_LABEL: Readonly<Record<InspectorTabId, string>> = {
  overview: "Overview",
  topology: "Topology",
  yaml: "YAML",
  events: "Events",
  related: "Related",
};

/** Which tab renders a section; the unified frame shows ONE tab at a time. */
const SECTION_TAB: Readonly<Record<string, InspectorTabId>> = {
  containers: "overview",
  environment: "overview",
  usage: "overview",
  history: "overview",
  spec: "overview",
  conditions: "overview",
  metadata: "overview",
  events: "events",
  json: "yaml",
};

function InspectorViewInner({
  activity,
  menuActions,
  onEditYaml,
  loadDescribe,
  peekDescribe,
  focusToken,
  loadEvents = podEvents,
  loadUsage = podUsage,
  loadPodSpec = describePodSpec,
  copyName = copyText,
  onShell,
  onContainerLogs,
  onContainerShell,
  onPortForward,
  onPortQuickForward,
  portForwards = [],
  onOpenPortForwards,
  safeCluster = false,
  actions,
  loadPodConfigRefs = resourcePodConfigRefs,
  loadPodEnvironment,
  revealSecret = secretReveal,
  onShowResource,
  resolveOwner,
  topology,
  onClose,
  rememberSections = true,
  sectionShortcuts = false,
  keepDeletedSnapshot = true,
  loadManifest = defaultLoadManifest,
}: InspectorViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { nudge: safeNudge, live: safeLive } = useSafeNudge();
  // CS-33: Topology panel toggle; the panel mounts only after the first open.
  const [topologySeen, setTopologySeen] = useState(false);
  // CS-46: the frame's selected tab; a tab outside the model is clamped to Overview.
  const [frameTab, setFrameTab] = useState<InspectorTabId>("overview");
  // CS-41: optional synchronous seed from the prefetch cache, read ONCE at mount.
  const [seed] = useState(() => {
    const p = podOfInspectorTarget(activity.target);
    return p === null || !peekDescribe ? null : peekDescribe(activity.clusterId, activity.namespace, p);
  });
  const [data, setData] = useState<PodDescribe | null>(seed ? seed.data : null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(seed ? seed.fetchedAt : null);
  const [loading, setLoading] = useState(seed === null);
  const [error, setError] = useState<unknown>(null);
  // CS-34: a reload answered 404 after a successful load.
  const [deleted, setDeleted] = useState(false);
  // Bumped by Retry/Refresh to re-run the load effect (same activity args).
  const [loadTick, setLoadTick] = useState(0);
  const reload = useCallback(() => setLoadTick((t) => t + 1), []);
  const hasDataRef = useRef(seed !== null);

  const { clusterId, namespace, target } = activity;
  const pod = podOfInspectorTarget(target);

  // CS-39: port-forward buttons (design §1.3). The first match of the
  // precedence order decides the reason shown for every TCP port of a card.
  const uid = useId();
  const podPortReason: string | null =
    data === null ? null : deleted ? "The pod was deleted" : data.phase !== "Running" ? "Pod is not running" : null;
  const forwardOf = (remotePort: number) =>
    portForwards.find(
      (f) => f.clusterId === clusterId && f.namespace === namespace && f.pod === pod && f.remotePort === remotePort,
    );

  // CS-39 quick forward: per `<container>-<port>-<proto>` pending / error state.
  // `pendingRef` guards a synchronous burst of clicks before React re-renders.
  const [quick, setQuick] = useState<Record<string, { starting: boolean; error: string | null }>>({});
  const pendingRef = useRef<Set<string>>(new Set());
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  // The error and pending state belong to one pod: drop them when it changes.
  useEffect(() => {
    pendingRef.current = new Set();
    setQuick({});
  }, [clusterId, namespace, pod]);
  const quickForward = (key: string, container: string, port: number) => {
    if (onPortQuickForward === undefined || pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    setQuick((q) => ({ ...q, [key]: { starting: true, error: null } }));
    const settle = (error: string | null) => {
      pendingRef.current.delete(key);
      if (!aliveRef.current) return;
      setQuick((q) => ({ ...q, [key]: { starting: false, error } }));
    };
    let started: Promise<void>;
    try {
      started = onPortQuickForward(container, port);
    } catch (e) {
      settle(startErrorText(e));
      return;
    }
    started.then(
      () => settle(null),
      (e: unknown) => settle(startErrorText(e)),
    );
  };

  // Copy name (CS-08b-2, UXR-16): status appears only after the first click
  // and is replaced on each click; a failed write never throws. The copied
  // text is ALWAYS the route-validated pod name from `activity.target` —
  // never the cluster-provided `data.name` (spoofing, design.md deviation 8).
  const [copyStatus, setCopyStatus] = useState<"Copied" | "Copy failed" | null>(null);
  const onCopyName = useCallback(() => {
    if (pod === null) return;
    copyName(pod).then(
      () => setCopyStatus("Copied"),
      () => setCopyStatus("Copy failed"),
    );
  }, [pod, copyName]);

  // Mount → ONE load; Retry/Refresh re-run it. The per-run `alive` flag
  // discards results after unmount (or after a newer load superseded this
  // one) — no state update on an unmounted view.
  useEffect(() => {
    if (pod === null) return; // unsupported target: error frame, zero calls
    let alive = true;
    setLoading(true);
    setError(null);
    loadDescribe(clusterId, namespace, pod).then(
      (d) => {
        if (!alive) return;
        hasDataRef.current = true;
        setData(d);
        setFetchedAt(Date.now());
        setDeleted(false);
        setLoading(false);
      },
      (err: unknown) => {
        if (!alive) return;
        if (hasDataRef.current && isNotFound(err)) {
          // Deleted while open: keep the last snapshot (frame dims + inerts it).
          setDeleted(true);
        } else {
          setError(err);
        }
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, pod, loadDescribe, loadTick]);

  // `d` moves DOM focus into the region — even mid-load (root always exists).
  useEffect(() => {
    if (focusToken !== undefined && focusToken > 0) rootRef.current?.focus();
  }, [focusToken]);

  const conditionsOpen = data !== null && data.conditions.some((c) => c.status === "False");
  const defs: readonly SectionDef[] = [
    { id: "containers", title: "Containers", defaultOpen: true },
    { id: "events", title: "Events", defaultOpen: true },
    { id: "environment", title: "Environment", defaultOpen: true },
    { id: "usage", title: "Usage", defaultOpen: false },
    { id: "history", title: "History", defaultOpen: true },
    { id: "spec", title: "Pod spec", defaultOpen: false },
    { id: "conditions", title: "Conditions", defaultOpen: conditionsOpen },
    { id: "metadata", title: "Metadata", defaultOpen: true },
    { id: "json", title: "Raw JSON", defaultOpen: true },
  ];
  const sections = useSectionState("pod", defs, { remember: rememberSections });
  const { setOpen } = sections;
  // Events / YAML are whole tabs: their one section is always open (nothing is remembered).
  const wholeTab = (id: string): boolean => id === "events" || id === "json";
  const isOpen = (id: string): boolean => wholeTab(id) || sections.isOpen(id);
  const toggle = (id: string, open: boolean): void => {
    if (!wholeTab(id)) setOpen(id, open);
  };
  const control = (id: string): SectionControl => ({
    open: isOpen(id),
    onToggle: (open) => toggle(id, open),
  });

  // Esc while the root itself holds focus (the `d` target); Esc from inside
  // the frame is handled (and stopped) by InspectorFrame.
  const onRootKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && e.target === e.currentTarget) onClose?.();
  };

  const showError = pod === null || error !== null;
  const showData = pod !== null && data !== null && error === null;
  const frameState: FrameState =
    !showError && data === null
      ? { kind: "loading" }
      : deleted && showData
        ? { kind: "deleted", lastSeen: new Date(fetchedAt ?? Date.now()) }
        : { kind: "ready" };

  // keepDeletedSnapshot=false: a deleted pod shows no snapshot at all.
  const dropSnapshot = deleted && !keepDeletedSnapshot;
  // CS-46 §2/§4: kind, tabs and actions come from the model (kind Pod, from the gvr).
  const model = inspectorModelOf({
    gvr: "v1/pods",
    namespace,
    name: pod ?? target,
    caps: {
      topology: topology !== undefined,
      logs: false,
      shell: showData && onShell !== undefined,
      portForward: false,
      scale: false,
      restart: false,
    },
  });
  const selected: InspectorTabId = model.tabs.includes(frameTab) ? frameTab : "overview";
  /** The frame shows ONE tab: only its sections are mounted (the pod describe lives above). */
  const show = (id: string): boolean => SECTION_TAB[id] === selected;

  // The status chip is the model badge (kept test id `inspector-status`).
  const badge =
    showData && !deleted ? (
      <span
        data-testid="inspector-status"
        className={`rounded border border-border px-1.5 py-0.5 font-medium ${STATUS_CLASS[statusTone(data.status)]}`}
      >
        {displayText(data.status)}
      </span>
    ) : undefined;

  const chips = (
    <>
      <span className="rounded border border-border px-1.5 py-0.5">{displayText(namespace)}</span>
      {copyStatus !== null && (
        <span data-testid="inspector-copy-status" role="status" className={copyStatus === "Copied" ? "text-ok" : "text-err"}>
          {copyStatus}
        </span>
      )}
    </>
  );

  // CS-37 (merge with CS-34): safe cluster => Shell stays visible but
  // `aria-disabled`; a click only announces the reason (useSafeNudge).
  const shellAction =
    showData && onShell !== undefined ? (
      <>
        <IconButton
          icon="shell"
          label={`Open shell in pod ${pod}`}
          data-testid="inspector-shell"
          disabled={deleted}
          title={deleted ? "The pod was deleted" : undefined}
          onClick={onShell}
          safe={safeCluster ? { reasonId: "inspector-shell-safe-reason", nudge: safeNudge } : undefined}
        />
        {safeCluster && (
          <>
            <span id="inspector-shell-safe-reason" className="sr-only">
              {SAFE_REASON}
            </span>
            {safeLive}
          </>
        )}
      </>
    ) : undefined;

  // Icon row from model.actions (ids -> handlers); an unbound action is not rendered.
  const rowActions = (
    <>
      {model.actions.map((act) => {
        if (act.id === "refresh") {
          return <IconButton key={act.id} icon={act.icon} label={act.label} data-testid="inspector-refresh" disabled={deleted} onClick={reload} />;
        }
        if (act.id === "shell") return <Fragment key={act.id}>{shellAction}</Fragment>;
        if (act.id === "edit-yaml" && onEditYaml !== undefined) {
          return <IconButton key={act.id} icon={act.icon} label={act.label} data-testid="inspector-edit-yaml" disabled={deleted} onClick={onEditYaml} />;
        }
        if (act.id === "copy-name") {
          return <IconButton key={act.id} icon={act.icon} label={act.label} data-testid="inspector-copy-name" onClick={onCopyName} />;
        }
        return null;
      })}
      {showData && !deleted && actions !== undefined && actions !== null && actions}
    </>
  );
  const copyKubectl = (): void => {
    if (pod !== null) void copyText(`kubectl get pods ${pod} -n ${namespace}`).catch(() => undefined);
  };
  const hasMenuActions = menuActions !== undefined && menuActions !== null;
  const menu =
    showData && !deleted ? (
      <>
        <button type="button" role="menuitem" data-testid="inspector-copy-kubectl" onClick={copyKubectl} className={MENU_ITEM}>
          Copy kubectl command
        </button>
        {hasMenuActions && menuActions}
      </>
    ) : undefined;

  let summary: ReactNode;
  let content: ReactNode;
  if (showError) {
    content = <ErrorFrame text={pod === null ? "Unsupported inspector target" : errorText(error)} onRetry={reload} />;
  } else if (showData && dropSnapshot) {
    content = (
      <p data-testid="inspector-snapshot-dropped" className="px-3 py-3 text-muted">
        Last snapshot not kept
      </p>
    );
  } else if (showData) {
    const mainContainers = data.containers.filter((c) => c.kind !== "init" && c.kind !== "ephemeral");
    const restarts = data.containers.reduce((n, c) => n + c.restartCount, 0);
    summary = (
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <Fact label="Ready">
            <span>
              {mainContainers.filter((c) => c.ready).length}/{mainContainers.length}
            </span>
          </Fact>
          <Fact label="Restarts">
            <span>{restarts}</span>
          </Fact>
          <Fact label="Node">
            <span data-testid="inspector-node">{displayText(data.node)}</span>
          </Fact>
          <Fact label="Pod IP">
            <span data-testid="inspector-pod-ip" className="mono">
              {displayText(data.podIp)}
            </span>
          </Fact>
          <Fact label="QoS">
            <span data-testid="inspector-qos">{qosText(data.qosClass)}</span>
          </Fact>
        </div>
        {fetchedAt !== null && (
          <p data-testid="inspector-fetched" className="text-muted">
            Fetched {clockTime(fetchedAt)} · source: kube API
          </p>
        )}
      </div>
    );

    const trueConditions = data.conditions.filter((c) => c.status === "True").length;
    content = (
      <div className="flex flex-col">
        {/* Deleted: the header no longer claims a live state; the last known one
            is part of the dimmed snapshot. */}
        {deleted && (
          <p className="border-b border-border px-3 py-2 text-muted">
            Last known status{" "}
            <span data-testid="inspector-status" className={STATUS_CLASS[statusTone(data.status)]}>
              {displayText(data.status)}
            </span>
          </p>
        )}
        {show("containers") && (
        <InspectorSection
          id="containers"
          title="Containers"
          count={data.containers.length}
          open={isOpen("containers")}
          onToggle={(open) => toggle("containers", open)}
        >
          {/* DTO order: main → init → ephemeral (B7). */}
          <div className="flex flex-col gap-2">
            {data.containers.map((c) => (
              <section
                key={c.name}
                data-testid={`inspector-container-${c.name}`}
                className="rounded border border-border bg-panel/50 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="mono text-sm font-semibold">
                    {displayText(c.name)}
                    {c.kind === "init" ? " (init)" : c.kind === "ephemeral" ? " (ephemeral)" : ""}
                  </h4>
                  {c.oomKilled && (
                    <span
                      data-testid={`inspector-oom-${c.name}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-err/40 bg-err/10 px-1.5 py-0.5 font-medium text-err"
                    >
                      <Icon name="warning" className="shrink-0" /> OOMKilled
                    </span>
                  )}
                </div>
                <div className="mt-1.5">
                  <span className="text-muted">Image </span>
                  <span className="mono [overflow-wrap:anywhere]">{displayText(c.image)}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>{stateText(c.state)}</span>
                  <span className="text-muted">Ready {c.ready ? "true" : "false"}</span>
                  <span>Restarts {c.restartCount}</span>
                </div>
                {c.lastState !== null && <div className="mt-1 text-muted">Last: {stateText(c.lastState)}</div>}

                {(onContainerLogs !== undefined || (onContainerShell !== undefined && c.kind !== "ephemeral")) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {onContainerLogs !== undefined && (
                      <IconButton
                        icon="logs"
                        label={`Logs of container ${c.name}`}
                        data-testid={`inspector-container-logs-${c.name}`}
                        onClick={() => onContainerLogs(c.name)}
                      />
                    )}
                    {onContainerShell !== undefined && c.kind !== "ephemeral" && (
                      <>
                        <IconButton
                          icon="shell"
                          label={`Shell in container ${c.name}`}
                          data-testid={`inspector-container-shell-${c.name}`}
                          aria-disabled={
                            safeCluster || c.kind === "init" || c.state.state !== "running" ? "true" : undefined
                          }
                          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                          onClick={() => {
                            // CS-37: shell/exec is a write on a safe cluster (fail closed).
                            if (safeCluster) {
                              safeNudge();
                              return;
                            }
                            if (c.kind === "init" || c.state.state !== "running") return;
                            onContainerShell(c.name);
                          }}
                        />
                        {safeCluster ? (
                          <span className="text-muted">{SAFE_REASON}</span>
                        ) : (
                          (c.kind === "init" || c.state.state !== "running") && (
                            <span className="text-muted">Container is not running</span>
                          )
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Requests/limits — raw quantities, `—` when unset (never 0). */}
                <div className="mt-2 grid grid-cols-[5.5rem_1fr_1fr] gap-x-3 gap-y-0.5">
                  <span className="text-muted">Resources</span>
                  <span className="text-muted">CPU</span>
                  <span className="text-muted">Memory</span>
                  <span className="text-muted">Requests</span>
                  <span data-testid={`inspector-req-${c.name}-cpu`} className="mono">
                    {quantityOf(c.resources.requests, "cpu")}
                  </span>
                  <span data-testid={`inspector-req-${c.name}-memory`} className="mono">
                    {quantityOf(c.resources.requests, "memory")}
                  </span>
                  <span className="text-muted">Limits</span>
                  <span data-testid={`inspector-lim-${c.name}-cpu`} className="mono">
                    {quantityOf(c.resources.limits, "cpu")}
                  </span>
                  <span data-testid={`inspector-lim-${c.name}-memory`} className="mono">
                    {quantityOf(c.resources.limits, "memory")}
                  </span>
                </div>

                {c.ports.length > 0 &&
                  ((onPortForward === undefined && onPortQuickForward === undefined) || c.kind !== "main" ? (
                    <div className="mt-1.5">
                      <span className="text-muted">Ports </span>
                      {c.ports.map((p, i) => (
                        <span key={`${p.containerPort}-${p.protocol ?? ""}-${p.name ?? ""}-${i}`} className="mono">
                          {i > 0 ? ", " : ""}
                          {p.name !== null ? `${displayText(p.name)} ` : ""}
                          {p.containerPort}/{displayText(p.protocol ?? "TCP")}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-muted">Ports</span>
                      {c.ports.map((p, i) => {
                        const proto = p.protocol ?? "TCP";
                        const isTcp = p.protocol === null || p.protocol === "TCP";
                        const protoText = displayText(proto);
                        const protoKey = proto.toLowerCase();
                        const key = `${c.name}-${p.containerPort}-${protoKey}`;
                        const iconLabel = `Port-forward ${p.containerPort}/${protoText} of container ${displayText(c.name)}`;
                        const chipLabel = `Forward ${p.containerPort}/${protoText} of container ${displayText(c.name)} to a free local port`;
                        const fwd = forwardOf(p.containerPort);
                        const qs = quick[key];
                        const state: "enabled" | "starting" | "active" | "disabled" = !isTcp
                          ? "disabled"
                          : fwd !== undefined
                            ? "active"
                            : podPortReason !== null
                              ? "disabled"
                              : qs?.starting === true
                                ? "starting"
                                : "enabled";
                        const iconDisabled = !isTcp || podPortReason !== null;
                        const portReasonId = `${uid}-port-reason-${key}`;
                        const podReasonId = `${uid}-ports-reason-${c.name}`;
                        const describedBy = !iconDisabled ? undefined : !isTcp ? portReasonId : podReasonId;
                        return (
                          <span
                            key={`${p.containerPort}-${p.protocol ?? ""}-${p.name ?? ""}-${i}`}
                            className="inline-flex flex-wrap items-center gap-1"
                          >
                            {p.name !== null && <span className="mono text-muted">{displayText(p.name)}</span>}
                            <button
                              type="button"
                              data-testid={`inspector-port-${key}`}
                              data-state={state}
                              title={chipLabel}
                              aria-label={
                                state === "active" && fwd !== undefined
                                  ? `Forward ${p.containerPort}/${protoText} of container ${displayText(c.name)}: active on 127.0.0.1:${fwd.localPort}, open forwards`
                                  : chipLabel
                              }
                              aria-busy={state === "starting" ? "true" : undefined}
                              aria-disabled={state === "disabled" ? "true" : undefined}
                              aria-describedby={state === "disabled" ? describedBy : undefined}
                              className="mono inline-flex min-h-6 items-center gap-1 rounded border border-border px-1.5 py-0.5 hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                              onClick={() => {
                                if (state === "active") onOpenPortForwards?.();
                                else if (state === "enabled") quickForward(key, c.name, p.containerPort);
                              }}
                            >
                              {p.containerPort}/{protoText}
                              {state === "active" && fwd !== undefined && (
                                <span
                                  data-testid={`inspector-port-active-${key}`}
                                  className="inline-flex items-center gap-1"
                                >
                                  <Icon name="status-dot" className="shrink-0 text-ok" />
                                  127.0.0.1:{fwd.localPort}
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              data-testid={`inspector-port-dialog-${key}`}
                              data-state={iconDisabled ? "disabled" : "enabled"}
                              title={iconLabel}
                              aria-label={iconLabel}
                              aria-disabled={iconDisabled ? "true" : undefined}
                              aria-describedby={describedBy}
                              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-border p-0.5 hover:bg-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                              onClick={() => {
                                if (!iconDisabled) onPortForward?.(c.name, p.containerPort);
                              }}
                            >
                              <Icon name="port-forward" className="shrink-0" />
                            </button>
                            {qs?.error != null && (
                              <span
                                role="alert"
                                data-testid={`inspector-port-error-${key}`}
                                className="break-words text-muted"
                              >
                                {qs.error}
                              </span>
                            )}
                            {!isTcp && (
                              <span
                                id={portReasonId}
                                data-testid={`inspector-port-reason-${key}`}
                                className="text-muted"
                              >
                                Only TCP ports can be forwarded
                              </span>
                            )}
                          </span>
                        );
                      })}
                      {podPortReason !== null &&
                        c.ports.some(
                          (p) =>
                            (p.protocol === null || p.protocol === "TCP") && forwardOf(p.containerPort) === undefined,
                        ) && (
                          <span
                            id={`${uid}-ports-reason-${c.name}`}
                            data-testid={`inspector-ports-reason-${c.name}`}
                            className="text-muted"
                          >
                            {podPortReason}
                          </span>
                        )}
                    </div>
                  ))}

                {c.env.length > 0 && (
                  <div className="mt-1.5">
                    <span className="text-muted">Env</span>
                    <ul data-testid={`inspector-env-${c.name}`} className="mt-0.5 flex flex-col gap-0.5">
                      {c.env.map((v, i) => (
                        <li key={`${v.name}-${i}`} className="mono [overflow-wrap:anywhere]">
                          {displayText(v.name)}: {envSourceText(v)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {c.envFrom.length > 0 && (
                  <div className="mt-1.5">
                    <span className="text-muted">Env from</span>
                    <ul className="mt-0.5 flex flex-col gap-0.5">
                      {c.envFrom.map((f, i) => (
                        <li key={`${f.kind}-${f.name}-${i}`} className="mono [overflow-wrap:anywhere]">
                          all keys of {f.kind === "secret" ? "secret" : "configmap"} {displayText(f.name)}
                          {f.prefix !== null && f.prefix !== "" ? ` (prefix ${displayText(f.prefix)})` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            ))}
          </div>
        </InspectorSection>
        )}

        {/* Events (CS-08b-1) — mounts only once the describe snapshot is shown. */}
        {/* CS-46: always mounted (one events load per pod); the Events tab only unhides it. */}
        <div hidden={!show("events")}>
          <InspectorEvents
            clusterId={clusterId}
            namespace={namespace}
            pod={pod}
            loadEvents={loadEvents}
            reloadToken={loadTick}
            section={control("events")}
          />
        </div>

        {/* CS-24 24-2: "Config & env" (lazy: 0 calls before its own expand). The
            panel Refresh (loadTick) refetches and re-masks. Deleted: the body
            is dropped, which re-masks every revealed Secret value. */}
        {show("environment") && (
        <InspectorSection
          id="environment"
          title="Environment"
          open={isOpen("environment")}
          onToggle={(open) => toggle("environment", open)}
        >
          {deleted ? (
            <p className="text-muted">Not available — the pod was deleted.</p>
          ) : loadPodEnvironment !== undefined ? (
            <InspectorEnvironment
              clusterId={clusterId}
              namespace={namespace}
              pod={pod}
              loadEnvironment={loadPodEnvironment}
              revealSecret={revealSecret}
              onShowResource={onShowResource}
              refreshToken={loadTick}
            />
          ) : (
            <InspectorPodConfig
              clusterId={clusterId}
              namespace={namespace}
              pod={pod}
              loadRefs={loadPodConfigRefs}
              revealSecret={revealSecret}
              onShowResource={onShowResource}
              refreshToken={loadTick}
              embedded
            />
          )}
        </InspectorSection>
        )}

        {/* Usage (CS-17 Step B) — closed by default; fetches on first open. */}
        {show("usage") && (
        <InspectorUsage
          clusterId={clusterId}
          namespace={namespace}
          pod={pod}
          loadUsage={loadUsage}
          reloadToken={loadTick}
          section={control("usage")}
        />
        )}

        {/* History (CS-32) — Prometheus history + CPU throttling; no request until a target is chosen. */}
        {show("history") && (
        <InspectorSection
          id="history"
          title="History"
          open={isOpen("history")}
          onToggle={(open) => toggle("history", open)}
        >
          <InspectorHistory
            clusterId={clusterId}
            namespace={namespace}
            pod={pod}
            containers={data.containers
              .filter((c) => c.kind !== "init")
              .map((c) => ({ name: c.name, cpuLimitMillis: cpuLimitMillis(c.resources.limits) }))}
            reloadToken={loadTick}
            embedded
          />
        </InspectorSection>
        )}

        {/* Pod spec (CS-08b-2) — closed by default; fetches on first open. */}
        {show("spec") && (
        <InspectorPodSpec
          clusterId={clusterId}
          namespace={namespace}
          pod={pod}
          loadPodSpec={loadPodSpec}
          reloadToken={loadTick}
          section={control("spec")}
        />
        )}

        {show("conditions") && data.conditions.length > 0 && (
          <InspectorSection
            id="conditions"
            title="Conditions"
            status={`${trueConditions}/${data.conditions.length} true`}
            open={isOpen("conditions")}
            onToggle={(open) => toggle("conditions", open)}
          >
            <div data-testid="inspector-conditions" className="flex flex-col gap-0.5">
              {data.conditions.map((cond, i) => (
                <div key={`${cond.type}-${i}`}>
                  {displayText(cond.type)} · {displayText(cond.status)} ·{" "}
                  {cond.reason === null ? "—" : displayText(cond.reason)}
                </div>
              ))}
            </div>
          </InspectorSection>
        )}

        {show("metadata") && (
        <InspectorSection
          id="metadata"
          title="Metadata"
          open={isOpen("metadata")}
          onToggle={(open) => toggle("metadata", open)}
        >
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1">
              <span className="text-muted">Controlled by</span>
              <span data-testid="inspector-controlled-by" className="min-w-0">
                {data.controlledBy === null ? (
                  "—"
                ) : (
                  <OwnerLink
                    owner={{ ...data.controlledBy, apiVersion: podOwnerApiVersion(data.controlledBy.kind) }}
                    namespace={namespace}
                    resolveOwner={resolveOwner}
                    onShowResource={onShowResource}
                  />
                )}
              </span>
              <span className="text-muted">Service account</span>
              <span data-testid="inspector-service-account">{displayText(data.serviceAccount)}</span>
              <span className="text-muted">Phase</span>
              <span>{displayText(data.phase)}</span>
              <span className="text-muted">Host IP</span>
              <span className="mono">{displayText(data.hostIp)}</span>
              <span className="text-muted">Priority</span>
              <span>{displayText(data.priorityClass)}</span>
              <span className="text-muted">Created</span>
              <span className="mono">{displayText(data.createdAt)}</span>
            </div>

            {data.labels.length > 0 && (
              <div>
                <h4 className="font-medium text-muted">Labels</h4>
                <div data-testid="inspector-labels" className="mono mt-0.5 flex flex-col gap-0.5 [overflow-wrap:anywhere]">
                  {data.labels.map((kv, i) => (
                    <div key={`${kv.key}-${i}`}>
                      {displayText(kv.key)}={displayText(kv.value)}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.annotations.length > 0 && (
              <div>
                <h4 className="font-medium text-muted">Annotations</h4>
                <div data-testid="inspector-annotations" className="mono mt-0.5 flex flex-col gap-0.5 [overflow-wrap:anywhere]">
                  {data.annotations.map((kv, i) => (
                    <div key={`${kv.key}-${i}`}>
                      {displayText(kv.key)}={displayText(kv.value)}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.lastAppliedBytes !== null && (
              <p data-testid="inspector-last-applied" className="text-muted">
                last-applied-configuration omitted ({data.lastAppliedBytes} bytes)
              </p>
            )}
          </div>
        </InspectorSection>
        )}

        {/* CS-34-3: Raw JSON (inspector.podRawJson) — closed, lazy; the manifest is
            fetched only while the section is open. */}
        {/* YAML tab: the pod manifest, fetched only while the tab is shown. */}
        {show("json") && (
          <InspectorSection
            id="json"
            title="Raw JSON"
            open={isOpen("json")}
            onToggle={(open) => toggle("json", open)}
          >
            <PodRawJson
              clusterId={clusterId}
              namespace={namespace}
              pod={pod}
              loadManifest={loadManifest}
              reloadToken={loadTick}
            />
          </InspectorSection>
        )}

        {selected === "related" && (
          <div data-testid="inspector-related" className="px-3 py-2">
            <span className="text-muted">Controlled by </span>
            {data.controlledBy === null ? (
              <span className="mono">—</span>
            ) : (
              <OwnerLink
                owner={{ ...data.controlledBy, apiVersion: podOwnerApiVersion(data.controlledBy.kind) }}
                namespace={namespace}
                resolveOwner={resolveOwner}
                onShowResource={onShowResource}
              />
            )}
          </div>
        )}

        {topology !== undefined && topologySeen && pod !== null && (
          <section
            data-testid="inspector-topology"
            hidden={selected !== "topology"}
            className="flex min-h-64 flex-col border-b border-border"
          >
            <TopologyPanel
              clusterId={clusterId}
              context={topology.context}
              namespace={topology.namespace}
              root={{ kind: "Pod", name: pod }}
              api={topology.api}
              onOpenNode={topology.onOpenNode}
            />
          </section>
        )}

        {data.truncated && (
          <p data-testid="inspector-truncated" role="status" className="px-3 py-2 text-warn">
            Payload truncated — some entries were cut to fit the describe bounds.
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-testid="inspector-view"
      role="region"
      aria-label={`Inspector · ${target}`}
      tabIndex={-1}
      aria-busy={loading}
      onKeyDown={onRootKeyDown}
      className="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-1 focus-visible:ring-accent"
    >
      <InspectorFrame
        idPrefix="inspector"
        ariaLabel={`${model.kind} ${pod ?? target}`}
        kindLabel={model.kind}
        name={pod ?? target}
        eyebrow={model.eyebrow}
        badge={badge}
        chips={chips}
        actions={rowActions}
        menu={menu}
        summary={summary}
        sections={[]}
        state={frameState}
        onClose={onClose}
        sectionShortcuts={sectionShortcuts}
        tabs={{
          items: model.tabs.map((id) => ({ id, label: TAB_LABEL[id] })),
          selected,
          onSelect: (id) => {
            const next = id as InspectorTabId;
            setFrameTab(next);
            if (next === "topology") setTopologySeen(true);
          },
        }}
      >
        {content}
      </InspectorFrame>
    </div>
  );
}
