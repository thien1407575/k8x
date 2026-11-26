/**
 * Destructive-action confirm dialog (ui-shell D5) for delete / scale /
 * rollout restart (CS-12-2, Zone C). Frozen contract:
 * openspec/changes/cs-12-mutations/design.md §4.3 (pinned by
 * `MutationDialog.test.tsx`); layout/copy beyond the pinned ids and strings
 * come from the approved `ui-ux.md` (§2.4–2.9, §5, §6).
 *
 * Rules (implementer):
 *   - delete / restart: `prepare` runs once on mount; scale: only after the
 *     user enters a replica count (0..MAX_SCALE_REPLICAS) and presses Review;
 *   - the dialog shows `planSummary(plan, contextName)` (context, namespace,
 *     kind/name as TEXT) and every `blastRadius(plan)` line;
 *   - `requiredPhrase(action, typedDeleteConfirm)` non-null ⇒ the field
 *     `mutation-confirm-phrase` (label `Type <phrase> to confirm`) is shown and
 *     Confirm stays disabled until the typed text equals the phrase exactly
 *     (case-sensitive, no trimming); `null` ⇒ no field, Confirm only (after
 *     the dry-run). `typedDeleteConfirm` (default true; CS-07 wires the
 *     setting `confirm.typedDelete`) false ⇒ delete needs Confirm only;
 *   - pods (`supportsForceDelete`) with kind "delete": checkbox
 *     `mutation-force` ("Force delete (grace period 0)"); checking/unchecking
 *     runs a NEW prepare with `forceDelete` / `delete` (dry-run first, new
 *     confirm id), Confirm disabled meanwhile; force always needs the phrase
 *     `force delete`, whatever `typedDeleteConfirm` says; no checkbox for
 *     other targets or kinds;
 *   - Confirm calls `execute({ clusterId, confirmId })` exactly once (double
 *     clicks ignored); a successful execute shows `doneText` and calls
 *     `onDone`; an execute error shows the alert and offers "Review again"
 *     (a new prepare — the confirm id was consumed);
 *   - Cancel / Escape close without executing; nothing is sent after unmount;
 *   - never render cluster strings as HTML; no icon library (DECISIONS #36).
 *
 * Focus (ui-ux §5): mount → the replicas field (scale) else the container;
 * plan ready → the typed phrase field if required, else Cancel; error → the
 * alert; Tab is trapped; on unmount focus returns to the trigger (or the
 * Inspector / table container when it is gone).
 *
 * CS-28 (slice 28-3, Zone C; design §4.3, ui-ux §2–4/§6): a cluster-scoped
 * target (`namespace` null/"") gets variant A copy — title
 * `Delete <Kind> <name>?`, rows Cluster/Kind/Name and the line
 * `Cluster-scoped object (not in any namespace)` instead of the namespace
 * summary; high-impact kinds (variant B) add the role=alert impact warning
 * and label the button `Delete <Kind>` (`Delete CRD` for CRDs). The typed
 * phrase is ALWAYS `delete` for cluster delete — the DECISIONS #40 skip
 * option applies to namespaced delete only (Q2 ruling). The backend's
 * static protected refusal renders variant C (Close only). After execute a
 * Namespace reports `Terminating`; deleting the window's pinned namespace
 * (`pinnedNamespace`, CS-27/Q3) shows the dismissible one-line notice —
 * `onDone` still fires so App can reset the pin to All namespaces.
 *
 * CS-22-4 additive: the `ops` prop reuses this shell for Confirm-only
 * undo/cordon/uncordon (cs-22-workload-ops ui-ux §3/§4) — frozen heading /
 * summary / blast / done texts, prepare once on mount, Cancel disabled while
 * executing. Absent ⇒ the CS-12 contract below is unchanged.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type {
  ClusterImpact,
  MutationAction,
  MutationDone,
  MutationKind,
  MutationPlan,
  ResourceRef,
} from "../../lib/mutation/mutation";
import {
  CONFIRM_PHRASE_DELETE,
  MAX_SCALE_REPLICAS,
  blastRadius,
  clusterImpact,
  doneText,
  executeMutation,
  planSummary,
  prepareMutation,
  requiredPhrase,
  supportsForceDelete,
} from "../../lib/mutation/mutation";
import { isRetryableError } from "../../lib/mutation/retryable";
import { ALL_NAMESPACES } from "../../lib/shell/activity";
import { errorText } from "../inspector/InspectorView";
import Icon from "../icons/Icon";
import IconButton from "../icons/IconButton";

/**
 * CS-22-4 additive shell reuse (cs-22-workload-ops ui-ux §3/§4, tasks 22-4
 * allowlist): a Confirm-only undo / cordon / uncordon flow. When set, `kind`
 * is not needed and every kind-derived text/action is replaced by these
 * values; the phase machine, testids, dry-run line, focus and error handling
 * are the CS-12 ones. Absent ⇒ the CS-12 behaviour is unchanged.
 */
export type MutationDialogOps = {
  /** `undo { revision }` | `cordon` | `uncordon` — prepared once on mount. */
  action: MutationAction;
  heading: string;
  /** Replaces `planSummary(plan, contextName)` (frozen ui-ux sentence). */
  summary: string;
  /** Replaces `blastRadius(plan)` (frozen ui-ux lines). */
  blast: string[];
  /** Replaces `doneText(done)` (frozen ui-ux sentence). */
  done: string;
};

export type MutationDialogProps = {
  clusterId: string;
  /** Kube context name of the window (shown as text). */
  contextName: string;
  target: ResourceRef;
  /** Required unless `ops` is set (CS-22 flows carry their own action). */
  kind?: MutationKind;
  /** Delete needs the typed word `delete` (default true). Never affects force
   * delete. CS-28: cluster-scoped delete ALWAYS needs the phrase — this
   * namespaced-only skip option never unlocks it (DECISIONS #40, Q2). */
  typedDeleteConfirm?: boolean;
  /** CS-28 Q3 (CS-27): the window's pinned namespace. When the deleted
   * object is exactly this Namespace, the done state shows the dismissible
   * "Showing all namespaces" notice; App resets the pin via `onDone`.
   * `null`/absent or `ALL_NAMESPACES` ⇒ no notice. Default null. */
  pinnedNamespace?: string | null;
  /** CS-22 additive: Confirm-only undo/cordon/uncordon shell (see type). */
  ops?: MutationDialogOps;
  prepare?: typeof prepareMutation;
  execute?: typeof executeMutation;
  onClose: () => void;
  onDone?: (done: MutationDone) => void;
};

type Phase = "input" | "preparing" | "ready" | "executing" | "done" | "error";

const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg disabled:opacity-50";
const ACCENT_BUTTON =
  "rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:bg-accent/20 disabled:opacity-50";
const DESTRUCTIVE_BUTTON =
  "rounded border border-err/40 bg-err/10 px-3 py-1 text-err hover:bg-err/20 disabled:opacity-50";
const FIELD = "w-full rounded border border-border bg-bg2 px-2 py-0.5 text-fg";
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Whole number 0..MAX_SCALE_REPLICAS, else `null` ("" / "-1" / "2.5" / "abc" / "1001"). */
function parseReplicas(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0 || n > MAX_SCALE_REPLICAS) return null;
  return n;
}

/** CS-49 §2.3: singular Title Case kind from the plural resource ("deployments" → "Deployment"). */
function kindLabel(resource: string): string {
  switch (resource) {
    case "deployments":
      return "Deployment";
    case "statefulsets":
      return "StatefulSet";
    case "daemonsets":
      return "DaemonSet";
  }
  const singular = resource.endsWith("s") ? resource.slice(0, -1) : resource;
  return singular.charAt(0).toUpperCase() + singular.slice(1);
}

/** Confirm label per action (ui-ux §2.4): one label per action. */
function confirmLabel(action: MutationAction): string {
  switch (action.type) {
    case "delete":
      return "Delete";
    case "forceDelete":
      return "Force delete";
    case "scale":
      return action.replicas === 0 ? "Scale to 0" : "Scale";
    case "restart":
      return "Restart";
    case "undo":
      return "Undo";
    case "cordon":
      return "Cordon";
    case "uncordon":
      return "Uncordon";
  }
}

/** In-progress label (ui-ux §2.5/§2.7). */
function executingLabel(action: MutationAction): string {
  switch (action.type) {
    case "delete":
    case "forceDelete":
      return "Deleting…";
    case "scale":
      return "Scaling…";
    case "restart":
      return "Restarting…";
    case "undo":
      return "Undoing…";
    case "cordon":
      return "Cordoning…";
    case "uncordon":
      return "Uncordoning…";
  }
}

/** Destructive tone for Delete / Force delete / Scale to 0 (ui-ux §2.4). */
function isDestructive(action: MutationAction): boolean {
  return action.type === "delete" || action.type === "forceDelete" || (action.type === "scale" && action.replicas === 0);
}

/** CS-28 ui-ux §3 — impact warning copy per `ClusterImpact` (verbatim). */
const CLUSTER_IMPACT_TEXT: Record<ClusterImpact, string> = {
  namespace: "Deletes the namespace and everything inside it (workloads, services, secrets, volumes claims).",
  crd: "Deletes this resource type and every custom resource of it in every namespace.",
  node: "Removes the Node object. Pods on it are evicted and rescheduled; the machine itself is not touched.",
  volume: "Deletes the PersistentVolume object. Data may be lost depending on its reclaim policy.",
  webhook: "Removing an admission webhook changes what the API server accepts. It may also unblock or break workloads.",
  apiService: "Removing an APIService can make an aggregated API (for example metrics) unavailable.",
  accessControl: "Removing a role or binding can lock users or workloads out.",
};

/** CS-28 variant C static message (ui-ux §4). */
const PROTECTED_REFUSAL_TEXT = "This object is protected and cannot be deleted from k8x.";

/**
 * CS-28 variant C: the backend's STATIC protected refusal (k8x-kube
 * `ClusterScopeProof::verify`, design D4: "`name` is a protected system
 * object — k8x does not delete it", serialized as `IpcError::Invalid`).
 * Matched on the fixed token only — never on cluster-provided text.
 */
function isProtectedRefusal(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { kind?: unknown; message?: unknown };
  return e.kind === "invalid" && typeof e.message === "string" && e.message.includes("protected system object");
}

export default function MutationDialog({
  clusterId,
  contextName,
  target,
  kind,
  typedDeleteConfirm = true,
  pinnedNamespace = null,
  ops,
  prepare = prepareMutation,
  execute = executeMutation,
  onClose,
  onDone,
}: MutationDialogProps): ReactElement {
  const [phase, setPhase] = useState<Phase>(
    ops === undefined && (kind === "scale" || kind === "restart") ? "input" : "preparing",
  );
  const [plan, setPlan] = useState<MutationPlan | null>(null);
  const [done, setDone] = useState<MutationDone | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [force, setForce] = useState(false);
  const [replicasText, setReplicasText] = useState("");
  const [typed, setTyped] = useState("");
  const [noticeDismissed, setNoticeDismissed] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const replicasRef = useRef<HTMLInputElement | null>(null);
  const phraseRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const reviewRef = useRef<HTMLButtonElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // A late prepare/execute result of a superseded run (or after unmount) is dropped.
  const prepareSeq = useRef(0);
  const mountedRef = useRef(true);
  const startedRef = useRef(false);
  const executingRef = useRef(false);
  const lastActionRef = useRef<MutationAction>(
    ops?.action ??
      (kind === "scale" ? { type: "scale", replicas: 0 } : kind === "restart" ? { type: "restart" } : { type: "delete" }),
  );

  const offerForce = kind === "delete" && supportsForceDelete(target);
  const replicasValue = parseReplicas(replicasText);

  // CS-28: cluster scope = the target carries no namespace (the backend
  // PROVES it from discovery before any dry-run; the dialog adapts copy).
  // CS-28 cluster-scope copy applies to the CS-12 delete flow only; the
  // CS-22 `ops` shell (cordon/uncordon on a node) keeps its frozen texts.
  const clusterScope = ops === undefined && (target.namespace === null || target.namespace === "");
  const impact = clusterScope ? clusterImpact(target) : null;
  const protectedRefusal = phase === "error" && isProtectedRefusal(error);

  // The action the CURRENT ticket holds once a plan is shown; otherwise the
  // action being (re-)prepared — so the phrase field keeps the right label
  // while a force toggle re-prepares (ui-ux §2.5b).
  const pendingAction: MutationAction =
    ops !== undefined
      ? ops.action
      : kind === "delete"
        ? force
          ? { type: "forceDelete" }
          : { type: "delete" }
        : kind === "restart"
          ? { type: "restart" }
          : { type: "scale", replicas: replicasValue ?? 0 };
  const showPlan = plan !== null && phase !== "input" && phase !== "error";
  const action: MutationAction = showPlan && plan !== null ? plan.action : pendingAction;
  // CS-28: cluster delete ALWAYS needs the typed word `delete` — the
  // DECISIONS #40 skip option (`typedDeleteConfirm`) is namespaced-only
  // (ui-ux §2–3, Q2 ruling: high-impact kinds keep typed `delete`).
  const phrase =
    clusterScope && kind === "delete" ? CONFIRM_PHRASE_DELETE : requiredPhrase(action, typedDeleteConfirm);
  const phraseMatches = phrase === null || typed === phrase;
  const confirmDisabled = phase !== "ready" || !phraseMatches;
  const destructive = isDestructive(action);

  const runPrepare = (next: MutationAction): void => {
    prepareSeq.current += 1;
    const seq = prepareSeq.current;
    lastActionRef.current = next;
    setPhase("preparing");
    setPlan(null);
    setError(null);
    setTyped("");
    prepare({ clusterId, target, action: next }).then(
      (p) => {
        if (!mountedRef.current || seq !== prepareSeq.current) return;
        setPlan(p);
        setPhase("ready");
      },
      (err: unknown) => {
        if (!mountedRef.current || seq !== prepareSeq.current) return;
        setError(err);
        setPhase("error");
      },
    );
  };

  // Mount: capture the focus trigger, move focus in, and (delete / restart)
  // prepare ONCE. `startedRef` makes React StrictMode's double effect send a
  // single prepare; `mountedRef` drops a result that lands after unmount.
  useEffect(() => {
    mountedRef.current = true;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (ops !== undefined) {
      // CS-22 Confirm-only flow: prepare the frozen ops action ONCE.
      containerRef.current?.focus();
      if (!startedRef.current) {
        startedRef.current = true;
        runPrepare(ops.action);
      }
    } else if (kind === "scale") {
      replicasRef.current?.focus();
    } else if (kind === "restart") {
      // CS-49 §2.1: Restart starts at the Review step; the dry-run runs on Review.
      reviewRef.current?.focus();
    } else {
      containerRef.current?.focus();
      if (!startedRef.current) {
        startedRef.current = true;
        runPrepare({ type: "delete" });
      }
    }
    return () => {
      mountedRef.current = false;
      const trigger = returnFocusRef.current;
      if (trigger !== null && trigger.isConnected) {
        trigger.focus();
      } else {
        const fallback =
          document.querySelector<HTMLElement>('[data-testid="inspector-view"]') ??
          document.querySelector<HTMLElement>('[data-testid="resource-scroll"]');
        fallback?.focus();
      }
    };
    // Mount-only: the dialog is remounted per flow (App keys it); the
    // captured `runPrepare` reads props that never change within a mount.
  }, []);

  // Focus when the plan becomes ready / an error appears (ui-ux §5).
  useEffect(() => {
    if (phase === "ready") {
      if (phrase !== null) phraseRef.current?.focus();
      else cancelRef.current?.focus();
    } else if (phase === "error") {
      errorRef.current?.focus();
    }
  }, [phase, phrase]);

  const onConfirm = (): void => {
    if (phase !== "ready" || plan === null || executingRef.current || !phraseMatches) return;
    executingRef.current = true;
    setPhase("executing");
    execute({ clusterId, confirmId: plan.confirmId }).then(
      (result) => {
        if (!mountedRef.current) return;
        setDone(result);
        setPhase("done");
        onDone?.(result);
      },
      (err: unknown) => {
        if (!mountedRef.current) return;
        executingRef.current = false;
        setError(err);
        setTyped("");
        setPhase("error");
      },
    );
  };

  const onReview = (): void => {
    if (kind === "restart") {
      runPrepare({ type: "restart" });
      return;
    }
    if (replicasValue === null) return;
    runPrepare({ type: "scale", replicas: replicasValue });
  };

  // CS-49 §2.3: stepper clamps to [0, MAX]; an empty/invalid field steps from 0.
  const step = (delta: number): void => {
    const current = replicasValue ?? 0;
    setReplicasText(String(Math.min(MAX_SCALE_REPLICAS, Math.max(0, current + delta))));
  };

  const onRetry = (): void => {
    runPrepare(lastActionRef.current);
  };

  const onToggleForce = (): void => {
    const next = !force;
    setForce(next);
    runPrepare(next ? { type: "forceDelete" } : { type: "delete" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    // Enter in the typed phrase field does NOT submit (ui-ux §5) — Confirm
    // must be pressed.
    if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.dataset.testid === "mutation-confirm-phrase") {
      e.preventDefault();
      return;
    }
    if (e.key === "Tab") {
      const root = containerRef.current;
      if (root === null) return;
      const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // CS-28 ui-ux §2/§4: cluster title names kind + name once the plan is
  // ready; variant C (backend protected refusal) says "Cannot delete".
  const heading =
    ops !== undefined
      ? ops.heading
      : clusterScope
        ? protectedRefusal
          ? `Cannot delete ${target.name}`
          : showPlan && plan !== null
            ? `Delete ${plan.kind} ${plan.name}?`
            : "Delete Resource"
        : kind === "scale"
          ? "Scale Workload"
          : kind === "restart"
            ? "Restart Workload"
            : offerForce
              ? "Delete Pod"
              : "Delete Resource";
  const showPhraseField = phrase !== null && (phase === "preparing" || phase === "ready" || phase === "executing");
  const showConfirm = phase === "preparing" || phase === "ready" || phase === "executing";
  const showForce = offerForce && (phase === "preparing" || phase === "ready" || phase === "executing");
  const mismatch = phase === "ready" && phrase !== null && typed !== "" && typed !== phrase;
  const replicasInvalid = replicasText !== "" && replicasValue === null;
  const blast = showPlan && plan !== null ? (ops !== undefined ? ops.blast : blastRadius(plan)) : [];
  // CS-28 ui-ux §3: high-impact kinds label the button `Delete <Kind>`
  // (`Delete CRD` for CustomResourceDefinition); ordinary kinds keep `Delete`.
  const clusterConfirmLabel =
    clusterScope && impact !== null && plan !== null
      ? `Delete ${plan.kind === "CustomResourceDefinition" ? "CRD" : plan.kind}`
      : null;
  // CS-28 ui-ux §6: a deleted Namespace reports `Terminating`, not `Deleted`.
  const statusText = done === null ? "" : clusterScope && plan?.kind === "Namespace" ? "Terminating" : doneText(done);
  // CS-28 Q3: the deleted Namespace was the window's pinned one — one-line
  // dismissible notice; App resets the pin to All namespaces via onDone.
  const q3Notice =
    phase === "done" &&
    done !== null &&
    !noticeDismissed &&
    clusterScope &&
    plan?.kind === "Namespace" &&
    pinnedNamespace !== null &&
    pinnedNamespace !== "" &&
    pinnedNamespace !== ALL_NAMESPACES &&
    pinnedNamespace === done.name;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Dim backdrop — clicking it does NOT close (ui-ux §5). */}
      <div data-testid="mutation-backdrop" className="absolute inset-0 bg-scrim/50" aria-hidden="true" />
      <div
        ref={containerRef}
        data-testid="mutation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mutation-dialog-title"
        aria-describedby={showPlan ? "mutation-summary" : undefined}
        tabIndex={-1}
        aria-busy={phase === "preparing"}
        onKeyDown={onKeyDown}
        className="relative z-10 flex max-h-[85vh] w-[30rem] max-w-full flex-col gap-3 overflow-y-auto rounded border border-border bg-panel p-4 text-xs shadow-lg outline-none"
      >
        <h2 id="mutation-dialog-title" className="text-sm font-semibold text-fg">
          {heading}
        </h2>

        {phase === "input" && (
          <>
            {/* Step 1 (scale): identity as text — no plan/Kind yet, so this is
                NOT `mutation-summary` (ui-ux §2.6). */}
            <p className="break-words text-muted [overflow-wrap:anywhere]">
              {kindLabel(target.resource)} <span className="mono">{target.name}</span> in namespace{" "}
              {target.namespace ?? ""} on context {contextName}
            </p>
            {kind === "restart" ? (
              <p className="text-muted">
                Pods are replaced one at a time following the rollout strategy. The pod template gets the{" "}
                <span className="mono">kubectl.kubernetes.io/restartedAt</span> annotation.
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                <label htmlFor="mutation-replicas-input" className="font-medium text-muted">
                  Replicas (0–{MAX_SCALE_REPLICAS})
                </label>
                <div className="flex items-center gap-1">
                  <input
                    ref={replicasRef}
                    id="mutation-replicas-input"
                    data-testid="mutation-replicas"
                    type="number"
                    min={0}
                    max={MAX_SCALE_REPLICAS}
                    inputMode="numeric"
                    value={replicasText}
                    onChange={(e) => setReplicasText(e.target.value)}
                    aria-invalid={replicasInvalid}
                    aria-describedby={replicasInvalid ? "mutation-replicas-error" : undefined}
                    className={FIELD}
                  />
                  <IconButton icon="minus" label="Decrease replicas" onClick={() => step(-1)} />
                  <IconButton icon="plus" label="Increase replicas" onClick={() => step(1)} />
                </div>
                {replicasInvalid && (
                  <p id="mutation-replicas-error" role="status" className="text-warn">
                    Enter a whole number from 0 to {MAX_SCALE_REPLICAS}.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {phase === "preparing" && (
          /* Content-shaped skeleton (ui-ux §2.5) — no centered spinner. */
          <div className="flex flex-col gap-2" aria-hidden="true">
            <div className="h-4 rounded bg-panel2" />
            <div className="h-4 w-2/3 rounded bg-panel2" />
          </div>
        )}

        {showPlan && plan !== null && (
          <>
            {clusterScope ? (
              /* CS-28 variant A (ui-ux §2): Cluster/Kind/Name rows as TEXT;
                 the cluster-scoped line replaces the namespace row. */
              <div id="mutation-summary" data-testid="mutation-summary" className="flex flex-col gap-1">
                <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                  <dt className="text-muted">Cluster</dt>
                  <dd className="mono break-words text-fg [overflow-wrap:anywhere]">{contextName}</dd>
                  <dt className="text-muted">Kind</dt>
                  <dd className="mono break-words text-fg [overflow-wrap:anywhere]">{plan.kind}</dd>
                  <dt className="text-muted">Name</dt>
                  <dd className="mono break-words text-fg [overflow-wrap:anywhere]">{plan.name}</dd>
                </dl>
                <p className="text-muted">Cluster-scoped object (not in any namespace)</p>
              </div>
            ) : (
              <p
                id="mutation-summary"
                data-testid="mutation-summary"
                className="break-words font-medium text-fg [overflow-wrap:anywhere]"
              >
                {ops !== undefined ? ops.summary : planSummary(plan, contextName)}
              </p>
            )}
            {clusterScope && impact !== null && (
              /* CS-28 variant B (ui-ux §3): icon + text, never colour only. */
              <div
                data-testid="mutation-cluster-impact"
                role="alert"
                className="flex items-start gap-2 rounded border border-warn/40 bg-warn/10 p-2"
              >
                <Icon name="warning" className="mt-0.5 shrink-0 text-warn" />
                <p className="break-words [overflow-wrap:anywhere]">
                  <strong>High impact.</strong> {CLUSTER_IMPACT_TEXT[impact]}
                </p>
              </div>
            )}
            {blast.length > 0 && (
              <ul data-testid="mutation-blast" className="flex list-disc flex-col gap-1 pl-5 text-muted">
                {blast.map((line) => (
                  <li key={line} className="break-words [overflow-wrap:anywhere]">
                    {line}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted">Checked with a server dry-run. Review expires {plan.expiresInSecs} s after preparing.</p>
          </>
        )}

        {showForce && (
          <label className="flex items-center gap-2 text-fg">
            <input
              type="checkbox"
              data-testid="mutation-force"
              checked={force}
              disabled={phase === "executing"}
              onChange={onToggleForce}
            />
            <span>Force delete (grace period 0)</span>
          </label>
        )}

        {showPhraseField && phrase !== null && (
          <div className="flex flex-col gap-1">
            <label htmlFor="mutation-phrase-input" className="font-medium text-muted">
              Type {phrase} to confirm
            </label>
            <input
              ref={phraseRef}
              id="mutation-phrase-input"
              data-testid="mutation-confirm-phrase"
              type="text"
              autoComplete="off"
              value={typed}
              disabled={phase !== "ready"}
              onChange={(e) => setTyped(e.target.value)}
              aria-invalid={typed !== "" && typed !== phrase}
              aria-describedby={mismatch ? "mutation-phrase-mismatch" : undefined}
              className={`${FIELD} mono`}
            />
            {mismatch && (
              <p id="mutation-phrase-mismatch" role="status" className="text-warn">
                Text does not match.
              </p>
            )}
          </div>
        )}

        {phase === "error" && protectedRefusal && (
          /* CS-28 variant C (ui-ux §4): static protected refusal — Close
             only, no Confirm and no Review again (a retry cannot succeed). */
          <div
            ref={errorRef}
            data-testid="mutation-protected"
            role="alert"
            tabIndex={-1}
            className="rounded border border-border bg-panel2 p-2 outline-none"
          >
            <p className="flex items-start gap-2 break-words font-medium text-muted [overflow-wrap:anywhere]">
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {PROTECTED_REFUSAL_TEXT}
            </p>
          </div>
        )}

        {phase === "error" && !protectedRefusal && (
          <div
            ref={errorRef}
            data-testid="mutation-error"
            role="alert"
            tabIndex={-1}
            className="rounded border border-err/40 bg-err/10 p-2 outline-none"
          >
            <p className="flex items-start gap-2 break-words font-medium text-err [overflow-wrap:anywhere]">
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {errorText(error)}
            </p>
          </div>
        )}

        {phase === "done" && done !== null && (
          <>
            <p data-testid="mutation-status" role="status" className="font-medium text-ok">
              {ops !== undefined ? ops.done : statusText}
            </p>
            {q3Notice && (
              <div
                data-testid="mutation-ns-deleted-notice"
                role="status"
                className="flex flex-wrap items-center gap-2 text-muted"
              >
                <span>Namespace {done.name} was deleted. Showing all namespaces.</span>
                <button
                  type="button"
                  data-testid="mutation-ns-deleted-notice-dismiss"
                  onClick={() => setNoticeDismissed(true)}
                  className="text-accent hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}
          </>
        )}

        <div className="flex items-center justify-end gap-2">
          {(phase === "input" || phase === "preparing" || phase === "ready" || phase === "executing") && (
            <button
              ref={cancelRef}
              type="button"
              data-testid="mutation-cancel"
              onClick={onClose}
              disabled={ops !== undefined && phase === "executing"}
              className={NEUTRAL_BUTTON}
            >
              Cancel
            </button>
          )}
          {(phase === "error" || phase === "done") && (
            <button type="button" data-testid="mutation-close" onClick={onClose} className={NEUTRAL_BUTTON}>
              Close
            </button>
          )}
          {phase === "error" && !protectedRefusal && isRetryableError(error) && (
            <button type="button" data-testid="mutation-retry" onClick={onRetry} className={ACCENT_BUTTON}>
              Retry
            </button>
          )}
          {phase === "input" && (
            <button
              ref={reviewRef}
              type="button"
              data-testid="mutation-review"
              disabled={kind !== "restart" && replicasValue === null}
              onClick={onReview}
              className={ACCENT_BUTTON}
            >
              Review
            </button>
          )}
          {showConfirm && (
            <button
              type="button"
              data-testid="mutation-confirm"
              disabled={confirmDisabled}
              onClick={onConfirm}
              className={destructive ? DESTRUCTIVE_BUTTON : ACCENT_BUTTON}
            >
              {phase === "preparing"
                ? "Preparing…"
                : phase === "executing"
                  ? executingLabel(action)
                  : (clusterConfirmLabel ?? confirmLabel(action))}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
