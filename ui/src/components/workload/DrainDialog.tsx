/**
 * CS-22-5 (Zone C) — the node drain dialog: options + preparing → preview
 * (blocked / evict / skipped groups, PDB summary) → progress (Channel events,
 * Cancel drain) → summary / error. Behaviour: approved ui-ux.md §5/§6 +
 * feature.md §4.4/§5; helpers pinned by `workload.test.ts` (READ-ONLY).
 * Implementer tests: `DrainDialog.test.tsx`.
 *
 * Rules (implementer):
 *   - Confirm-only (maintainer ruling 2026-11-16) — no typed phrase, with or
 *     without the risk options; both checkboxes default OFF;
 *   - prepare runs at once with defaults; every option change (checkbox, or
 *     budget commit on blur/Enter) runs a NEW prepare (new drain id); Confirm
 *     disabled meanwhile; a blocked plan has no ticket ⇒ Drain disabled;
 *   - execute sends exactly `{ clusterId, drainId }`; progress comes from the
 *     Channel events; Cancel drain is live during the run (no confirm step);
 *     Esc does NOT close a running drain (hint instead);
 *   - the node stays cordoned in every outcome — the summary says so;
 *   - cluster strings (pod/ns names) render as text nodes only.
 *
 * Focus (ui-ux §6): mount → Cancel; error → the alert; summary → the sentence;
 * a re-prepare keeps focus on the toggled control. Tab is trapped; on unmount
 * focus returns to the opener. One sr-only polite live region carries the
 * announcements (pod rows / elapsed clock are not live).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import {
  DRAIN_MAX_TIMEOUT_SECS,
  cancelDrain,
  drainBlockerHints,
  drainPodLine,
  drainSummaryText,
  executeDrain,
  prepareDrain,
  type DrainEvent,
  type DrainOptions,
  type DrainPlan,
  type DrainPodPlan,
  type DrainSummary,
  type PodOutcome,
  type PodResult,
} from "../../lib/workload/workload";
import { errorText } from "../inspector/InspectorView";
import Icon from "../icons/Icon";

export type DrainDialogProps = {
  clusterId: string;
  /** Kube context name of the window (shown as text). */
  contextName: string;
  node: string;
  /** Cluster display name / server host the window already knows (ui-ux
   *  Q13); null/absent ⇒ the context block drops the Cluster row. */
  clusterName?: string | null;
  prepare?: typeof prepareDrain;
  execute?: typeof executeDrain;
  cancel?: typeof cancelDrain;
  onClose: () => void;
  /** Summary phase: close this dialog and open the uncordon dialog (Q11). */
  onUncordon: () => void;
};

type Phase = "preparing" | "ready" | "executing" | "summary" | "error";

const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg disabled:opacity-50";
const ACCENT_BUTTON =
  "rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:bg-accent/20 disabled:opacity-50";
const DESTRUCTIVE_BUTTON =
  "rounded border border-err/40 bg-err/10 px-3 py-1 text-err hover:bg-err/20 disabled:opacity-50";
const FIELD = "w-full rounded border border-border bg-bg2 px-2 py-0.5 text-fg";
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const DEFAULT_OPTIONS: DrainOptions = { deleteEmptydirData: false, force: false, timeoutSecs: 300 };

/** Whole number 1..DRAIN_MAX_TIMEOUT_SECS, else `null` ("" / "0" / "1801" / "2.5" / "abc"). */
function parseBudget(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > DRAIN_MAX_TIMEOUT_SECS) return null;
  return n;
}

const podId = (p: { namespace: string; name: string }): string => `${p.namespace}/${p.name}`;

/** `drainPodLine(pod)` minus its `ns/name — ` prefix (the sub-line, ui-ux §5.3). */
function podSubLine(pod: DrainPodPlan): string {
  const line = drainPodLine(pod);
  const prefix = `${podId(pod)} — `;
  return line.startsWith(prefix) ? line.slice(prefix.length) : line;
}

/** Right-cell disposition word (text, not colour only — ui-ux §5.3). */
function dispositionWord(pod: DrainPodPlan): string {
  if (pod.disposition === "evict") return "evict";
  if (pod.disposition === "blockedUnmanaged" || pod.disposition === "blockedEmptyDir") return "blocked";
  return "skip";
}

/** Result label + tone (ui-ux §5.5/§5.6 — text first, colour reinforces). */
function outcomeLabel(outcome: PodOutcome): { text: string; tone: string } {
  switch (outcome) {
    case "evicted":
      return { text: "Evicted", tone: "text-ok" };
    case "gone":
      return { text: "Already gone", tone: "text-ok" };
    case "changed":
      return { text: "Skipped: pod was replaced", tone: "text-muted" };
    case "blocked":
      return { text: "Blocked by a PodDisruptionBudget", tone: "text-warn" };
    case "failed":
      return { text: "Failed", tone: "text-err" };
    case "notAttempted":
      return { text: "Not attempted", tone: "text-muted" };
  }
}

/** Extra warn note by summary state (ui-ux §5.6); `null` ⇒ none. */
function summaryNote(summary: DrainSummary): string | null {
  switch (summary.state) {
    case "completed":
      return null;
    case "incomplete":
      return "Some pods were not evicted. They keep running on the node.";
    case "cancelled":
      return "You cancelled. No further pods were evicted. The node is still cordoned; uncordon it if you do not plan to continue.";
    case "timedOut":
      return "The time budget ended while a PodDisruptionBudget was still blocking. Pods not evicted keep running on the node.";
    case "aborted":
      return summary.cordoned ? "The cluster refused an eviction (permission), so nothing more was sent." : null;
  }
}

export default function DrainDialog({
  clusterId,
  contextName,
  node,
  clusterName = null,
  prepare = prepareDrain,
  execute = executeDrain,
  cancel = cancelDrain,
  onClose,
  onUncordon,
}: DrainDialogProps): ReactElement {
  const [phase, setPhase] = useState<Phase>("preparing");
  const [plan, setPlan] = useState<DrainPlan | null>(null);
  const [summary, setSummary] = useState<DrainSummary | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [live, setLive] = useState("");

  // Options (editable in preparing/ready).
  const [force, setForce] = useState(false);
  const [emptydir, setEmptydir] = useState(false);
  const [budgetText, setBudgetText] = useState("300");
  const [budgetError, setBudgetError] = useState(false);

  // Progress (executing).
  const [cordoned, setCordoned] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [total, setTotal] = useState(0);
  const [results, setResults] = useState<Map<string, PodResult>>(new Map());
  const [retrying, setRetrying] = useState<Map<string, number>>(new Map());
  const [elapsed, setElapsed] = useState(0);
  const [escHint, setEscHint] = useState(false);
  const [mayHaveStarted, setMayHaveStarted] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const forceRef = useRef<HTMLInputElement | null>(null);
  const emptydirRef = useRef<HTMLInputElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const summaryRef = useRef<HTMLParagraphElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // A late prepare result of a superseded run (or after unmount) is dropped.
  const prepareSeq = useRef(0);
  // A late Channel event / execute settle of a superseded run is dropped.
  const runSeq = useRef(0);
  const mountedRef = useRef(true);
  const startedRef = useRef(false);
  const executingRef = useRef(false);
  const finishedRef = useRef(false);
  const finishedShownRef = useRef(false);
  const committedRef = useRef<DrainOptions>(DEFAULT_OPTIONS);
  const startRef = useRef(0);

  const runPrepare = (options: DrainOptions): void => {
    prepareSeq.current += 1;
    runSeq.current += 1; // supersede any running drain's events
    const seq = prepareSeq.current;
    committedRef.current = options;
    setPhase("preparing");
    setPlan(null);
    setSummary(null);
    setError(null);
    setLive("");
    setEscHint(false);
    setMayHaveStarted(false);
    prepare({ clusterId, node, options }).then(
      (p) => {
        if (!mountedRef.current || seq !== prepareSeq.current) return;
        setPlan(p);
        setPhase("ready");
        setLive(
          p.blockedCount > 0
            ? `Preview ready. ${p.blockedCount} pods are blocked; enable the matching option.`
            : `Preview ready. ${p.evictCount} pods will be evicted. Confirm is available.`,
        );
      },
      (err: unknown) => {
        if (!mountedRef.current || seq !== prepareSeq.current) return;
        setError(err);
        setPhase("error");
      },
    );
  };

  // Mount: capture the focus trigger, focus Cancel (the safe default), and
  // prepare ONCE with the defaults. `startedRef` makes StrictMode's double
  // effect send a single prepare; `mountedRef` drops a late result.
  useEffect(() => {
    mountedRef.current = true;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    if (!startedRef.current) {
      startedRef.current = true;
      runPrepare(DEFAULT_OPTIONS);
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
    // Mount-only: the dialog is remounted per flow (App keys it).
  }, []);

  // Focus the alert / the summary sentence when those phases appear (ui-ux §6).
  // A re-prepare deliberately does NOT move focus (it stays on the checkbox).
  useEffect(() => {
    if (phase === "error") errorRef.current?.focus();
    else if (phase === "summary") summaryRef.current?.focus();
  }, [phase]);

  // Client-side elapsed clock while executing (Q5 — never a remaining time).
  useEffect(() => {
    if (phase !== "executing") return;
    const start = startRef.current;
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  const finishRun = (s: DrainSummary): void => {
    if (finishedShownRef.current) return; // idempotent: Finished event AND promise
    finishedShownRef.current = true;
    executingRef.current = false;
    setSummary(s);
    setPhase("summary");
    setLive(drainSummaryText(s));
  };

  const handleEvent = (event: DrainEvent): void => {
    switch (event.kind) {
      case "started":
        setTotal(event.total);
        break;
      case "cordoned":
        setCordoned(true);
        setLive("Node cordoned.");
        break;
      case "podRetrying": {
        const id = `${event.namespace}/${event.name}`;
        setRetrying((prev) => new Map(prev).set(id, event.attempt));
        setLive(`Pod ${event.name} is blocked by a PodDisruptionBudget. Retry ${event.attempt}.`);
        break;
      }
      case "podDone": {
        const id = podId(event.result);
        setResults((prev) => new Map(prev).set(id, event.result));
        if (event.result.outcome === "evicted" || event.result.outcome === "gone") {
          setLive(`Evicted ${event.result.name}.`);
        }
        break;
      }
      case "finished":
        finishedRef.current = true;
        finishRun(event.summary);
        break;
    }
  };

  const onConfirm = (): void => {
    if (phase !== "ready" || plan === null || plan.drainId === null || executingRef.current) return;
    executingRef.current = true;
    finishedRef.current = false;
    finishedShownRef.current = false;
    runSeq.current += 1;
    const seq = runSeq.current;
    const drainId = plan.drainId;
    setPhase("executing");
    setCordoned(false);
    setCancelling(false);
    setResults(new Map());
    setRetrying(new Map());
    setTotal(plan.evictCount);
    setElapsed(0);
    setEscHint(false);
    setMayHaveStarted(false);
    startRef.current = Date.now();
    setLive("Drain started. Cordoning the node.");
    execute({ clusterId, drainId }, (event) => {
      if (!mountedRef.current || seq !== runSeq.current) return;
      handleEvent(event);
    }).then(
      (s) => {
        if (!mountedRef.current || seq !== runSeq.current) return;
        finishRun(s);
      },
      (err: unknown) => {
        if (!mountedRef.current || seq !== runSeq.current || finishedShownRef.current) return;
        executingRef.current = false;
        setError(err);
        setMayHaveStarted(!finishedRef.current); // Q7: no Finished received
        setPhase("error");
      },
    );
  };

  const onCancelDrain = (): void => {
    if (cancelling || plan === null || plan.drainId === null) return;
    setCancelling(true);
    setLive("Cancelling the drain.");
    // Cancel is the safe direction — no confirm step; a refusal never blocks
    // the run (the Finished event still settles the dialog).
    cancel(plan.drainId).catch(() => undefined);
  };

  const onToggleForce = (): void => {
    const next = !force;
    setForce(next);
    forceRef.current?.focus(); // focus stays on the toggled checkbox (ui-ux §5.4)
    runPrepare({ ...committedRef.current, force: next });
  };

  const onToggleEmptydir = (): void => {
    const next = !emptydir;
    setEmptydir(next);
    emptydirRef.current?.focus();
    runPrepare({ ...committedRef.current, deleteEmptydirData: next });
  };

  const commitBudget = (): void => {
    const n = parseBudget(budgetText);
    if (n === null) {
      setBudgetError(true);
      return;
    }
    setBudgetError(false);
    if (n === committedRef.current.timeoutSecs) return; // unchanged ⇒ no new ticket
    runPrepare({ ...committedRef.current, timeoutSecs: n });
  };

  const onReview = (): void => {
    runPrepare(committedRef.current);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (phase === "executing") {
        setEscHint(true); // a running drain is NOT closed by Esc (ui-ux §6)
        return;
      }
      onClose();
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

  // ---- derived render state -------------------------------------------------
  const showOptions = phase === "preparing" || phase === "ready";
  const showPreview = phase === "ready" && plan !== null;
  const blocked = plan !== null && plan.drainId === null;
  const confirmDisabled = phase !== "ready" || plan === null || plan.drainId === null;
  const confirmLabel = phase === "preparing" ? "Preparing…" : phase === "executing" ? "Draining…" : "Drain";

  const evictPods = plan !== null ? plan.pods.filter((p) => p.disposition === "evict") : [];
  const skipPods = plan !== null ? plan.pods.filter((p) => p.disposition.startsWith("skip")) : [];
  const blockedPods = plan !== null ? plan.pods.filter((p) => p.disposition.startsWith("blocked")) : [];

  // The first evictable pod without a result after Cordoned is "Evicting…" (Q8).
  let firstPendingId: string | null = null;
  if (cordoned) {
    for (const p of evictPods) {
      if (!results.has(podId(p))) {
        firstPendingId = podId(p);
        break;
      }
    }
  }

  const progressText = cancelling
    ? "Cancelling… the current request finishes, then the drain stops."
    : !cordoned
      ? `Cordoning node ${node}…`
      : `Draining node ${node}: ${results.size} of ${total} pods done`;

  const budgetSecs = plan?.options.timeoutSecs ?? 300;

  const pdbSummary = (p: DrainPlan): string => {
    const evict = p.pods.filter((pod) => pod.disposition === "evict");
    const blockedByBudget = evict.filter((pod) => pod.pdb === "blocked").length;
    const unknown = evict.filter((pod) => pod.pdb === "unknown").length;
    let text =
      blockedByBudget > 0
        ? `PodDisruptionBudgets: ${blockedByBudget} of ${p.evictCount} pods are blocked by a budget right now; k8x retries with backoff until the time budget ends.`
        : "PodDisruptionBudgets: no budget blocks an eviction right now.";
    if (unknown > 0) text += ` ${unknown} pod(s) could not be checked.`;
    return text;
  };

  const errorMessage = (): string => {
    const base = errorText(error);
    const msg =
      typeof error === "object" && error !== null && typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : "";
    const parts = [base];
    if (msg.includes("confirm")) parts.push("This review expired or is no longer valid. Review it again to confirm.");
    if (msg.includes("too many")) parts.push("This node has more than 200 pods. Use kubectl drain for it.");
    if (mayHaveStarted) parts.push("The drain may have started. Check the node before trying again.");
    return parts.join(" ");
  };

  const previewPodRow = (pod: DrainPodPlan): ReactElement => {
    const id = podId(pod);
    const subTone =
      pod.disposition.startsWith("blocked") ? "text-err" : pod.pdb === "blocked" ? "text-warn" : "text-muted";
    return (
      <div key={id} data-testid={`drain-pod-${id}`} className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="mono break-words text-fg [overflow-wrap:anywhere]">{id}</span>
          <span className="shrink-0 text-muted">{dispositionWord(pod)}</span>
        </div>
        <p className={`break-words [overflow-wrap:anywhere] ${subTone}`}>{podSubLine(pod)}</p>
      </div>
    );
  };

  const progressPodRow = (pod: DrainPodPlan): ReactElement => {
    const id = podId(pod);
    const r = results.get(id);
    let text: string;
    let tone: string;
    if (r !== undefined) {
      const label = outcomeLabel(r.outcome);
      text = label.text;
      tone = label.tone;
    } else {
      const attempt = retrying.get(id);
      if (attempt !== undefined) {
        text = `Blocked by a PodDisruptionBudget — retry ${attempt}`;
        tone = "text-warn";
      } else if (cordoned && id === firstPendingId) {
        text = "Evicting…";
        tone = "text-info";
      } else {
        text = "Pending";
        tone = "text-muted";
      }
    }
    return (
      <div key={id} data-testid={`drain-pod-${id}`} className="flex items-center justify-between gap-2">
        <span className="mono break-words text-fg [overflow-wrap:anywhere]">{id}</span>
        <span className={`shrink-0 ${tone}`}>{text}</span>
      </div>
    );
  };

  const group = (testid: string, title: string, rows: ReactElement[]): ReactElement => (
    <section data-testid={testid} className="flex flex-col gap-1 rounded border border-border p-2">
      <h3 className="font-medium text-muted">{title}</h3>
      <div className="flex flex-col gap-1.5">{rows}</div>
    </section>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Dim backdrop — clicking it does NOT close (ui-ux §6). */}
      <div data-testid="drain-backdrop" className="absolute inset-0 bg-scrim/50" aria-hidden="true" />
      <div
        ref={containerRef}
        data-testid="drain-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drain-dialog-title"
        tabIndex={-1}
        aria-busy={phase === "preparing" || phase === "executing"}
        onKeyDown={onKeyDown}
        className="relative z-10 flex max-h-[85vh] w-[40rem] max-w-full flex-col gap-3 overflow-y-auto rounded border border-border bg-panel p-4 text-xs shadow-lg outline-none"
      >
        <h2 id="drain-dialog-title" className="text-sm font-semibold text-fg">
          Drain Node
        </h2>

        {/* Context block — the 2nd element once a plan exists (ui-ux §5.1). */}
        {plan !== null && (
          <div data-testid="drain-context" className="mono flex flex-col gap-0.5 text-muted">
            <span>Context {contextName}</span>
            {clusterName !== null && <span>Cluster {clusterName}</span>}
            <span>Node {node}</span>
          </div>
        )}

        {/* Intro before the first plan; the counts sentence replaces it. */}
        {plan === null && phase === "preparing" && (
          <p className="break-words text-muted [overflow-wrap:anywhere]">
            Drain node {node} on context {contextName}
          </p>
        )}

        {showPreview && plan !== null && (
          <>
            <p
              id="drain-counts"
              data-testid="drain-counts"
              className="break-words font-medium text-fg [overflow-wrap:anywhere]"
            >
              Drain node {node} on context {contextName}: {plan.evictCount} to evict, {plan.skipCount} skipped,{" "}
              {plan.blockedCount} blocked
            </p>
            <p data-testid="drain-cordon-note" className="text-muted">
              {plan.alreadyCordoned
                ? "This node is already cordoned."
                : "The node will be cordoned first. It stays cordoned after the drain, whatever the outcome."}
            </p>
          </>
        )}

        {showOptions && (
          <fieldset data-testid="drain-options" className="flex flex-col gap-2 rounded border border-border p-2">
            <legend className="px-1 font-medium text-muted">Options (all off by default)</legend>
            <div className="flex flex-col gap-1">
              <label htmlFor="drain-budget-input" className="font-medium text-muted">
                Time budget (seconds, 1–{DRAIN_MAX_TIMEOUT_SECS})
              </label>
              <input
                id="drain-budget-input"
                data-testid="drain-budget"
                type="text"
                inputMode="numeric"
                value={budgetText}
                onChange={(e) => {
                  setBudgetText(e.target.value);
                  setBudgetError(false);
                }}
                onBlur={commitBudget}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitBudget();
                  }
                }}
                aria-invalid={budgetError}
                aria-describedby={budgetError ? "drain-budget-hint drain-budget-error" : "drain-budget-hint"}
                className={FIELD}
              />
              <p id="drain-budget-hint" className="text-muted">
                Stops retrying and ends the drain after this long. The node stays cordoned.
              </p>
              {budgetError && (
                <p id="drain-budget-error" data-testid="drain-budget-error" role="status" className="text-warn">
                  Enter a whole number from 1 to {DRAIN_MAX_TIMEOUT_SECS}.
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2 text-fg">
                <input
                  ref={forceRef}
                  type="checkbox"
                  data-testid="drain-force"
                  checked={force}
                  onChange={onToggleForce}
                  aria-describedby="drain-force-hint"
                />
                <span>Force</span>
              </label>
              <p id="drain-force-hint" className="text-muted">
                Also evicts pods that no controller manages. They are deleted and will not be recreated.
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2 text-fg">
                <input
                  ref={emptydirRef}
                  type="checkbox"
                  data-testid="drain-emptydir"
                  checked={emptydir}
                  onChange={onToggleEmptydir}
                  aria-describedby="drain-emptydir-hint"
                />
                <span>Delete emptyDir data</span>
              </label>
              <p id="drain-emptydir-hint" className="text-muted">
                Also evicts pods that use emptyDir volumes. Data in those volumes is lost.
              </p>
            </div>
          </fieldset>
        )}

        {phase === "preparing" && (
          /* Content-shaped skeleton (ui-ux §5.2) — no centered spinner. */
          <div data-testid="drain-skeleton" className="flex flex-col gap-2" aria-hidden="true">
            <div className="h-4 rounded bg-panel2" />
            <div className="h-4 w-2/3 rounded bg-panel2" />
            <div className="h-4 w-1/2 rounded bg-panel2" />
          </div>
        )}

        {/* Blocked alert + verbatim hints (ui-ux §5.4) — focus stays on the
            toggled checkbox, so this alert is NOT focused. */}
        {showPreview && plan !== null && blocked && (
          <div
            data-testid="drain-blocked-alert"
            role="alert"
            className="rounded border border-err/40 bg-err/10 p-2"
          >
            <p className="flex items-start gap-2 break-words font-medium text-err [overflow-wrap:anywhere]">
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {plan.blockedCount} pod(s) block this drain. Drain is unavailable until they are unblocked.
            </p>
            <ul data-testid="drain-blocker-hints" className="mt-1 flex list-disc flex-col gap-1 pl-5 text-muted">
              {drainBlockerHints(plan).map((hint) => (
                <li key={hint} className="break-words [overflow-wrap:anywhere]">
                  {hint}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Preview pod groups: Blocked → Will be evicted → Skipped (ui-ux §5.3). */}
        {showPreview && plan !== null && (
          <>
            {blockedPods.length > 0 &&
              group("drain-group-blocked", `BLOCKED (${blockedPods.length})`, blockedPods.map(previewPodRow))}
            {evictPods.length > 0 &&
              group("drain-group-evict", `WILL BE EVICTED (${evictPods.length})`, evictPods.map(previewPodRow))}
            {skipPods.length > 0 &&
              group("drain-group-skipped", `SKIPPED (${skipPods.length})`, skipPods.map(previewPodRow))}
            <p data-testid="drain-pdb-summary" className="text-muted">
              {pdbSummary(plan)}
            </p>
            <p data-testid="drain-freshness" className="text-muted">
              Checked with a server dry-run. Review expires {plan.expiresInSecs} s after preparing. The pod list is
              fixed at review time; pods that arrive later are not touched.
            </p>
          </>
        )}

        {/* Progress (ui-ux §5.5). */}
        {phase === "executing" && plan !== null && (
          <>
            <p data-testid="drain-progress" className="break-words font-medium text-fg [overflow-wrap:anywhere]">
              {progressText}
            </p>
            <p data-testid="drain-elapsed" className="text-muted">
              Time budget {budgetSecs} s · elapsed {elapsed} s
            </p>
            {escHint && (
              <p data-testid="drain-esc-hint" className="text-warn">
                A drain is running. Use Cancel drain to stop it; Esc does not close this window.
              </p>
            )}
            {evictPods.length > 0 &&
              group("drain-group-evict", `EVICTIONS (${evictPods.length})`, evictPods.map(progressPodRow))}
            {skipPods.length > 0 &&
              group("drain-group-skipped", `SKIPPED (${skipPods.length})`, skipPods.map(previewPodRow))}
          </>
        )}

        {/* Summary (ui-ux §5.6). */}
        {phase === "summary" && summary !== null && (
          <>
            <p
              ref={summaryRef}
              data-testid="drain-summary"
              role="status"
              tabIndex={-1}
              className={`break-words font-medium outline-none [overflow-wrap:anywhere] ${
                summary.state === "completed" ? "text-ok" : "text-warn"
              }`}
            >
              {drainSummaryText(summary)}
            </p>
            {summaryNote(summary) !== null && (
              <p data-testid="drain-note" className="text-warn">
                {summaryNote(summary)}
              </p>
            )}
            {group(
              "drain-results",
              `RESULTS (${summary.results.length})`,
              summary.results.map((r) => {
                const id = podId(r);
                const label = outcomeLabel(r.outcome);
                const text = r.attempts > 1 ? `${label.text} · ${r.attempts} attempts` : label.text;
                return (
                  <div key={id} data-testid={`drain-pod-${id}`} className="flex items-center justify-between gap-2">
                    <span className="mono break-words text-fg [overflow-wrap:anywhere]">{id}</span>
                    <span className={`shrink-0 ${label.tone}`}>{text}</span>
                  </div>
                );
              }),
            )}
          </>
        )}

        {/* Error (ui-ux §5.7). */}
        {phase === "error" && (
          <div
            ref={errorRef}
            data-testid="drain-error"
            role="alert"
            tabIndex={-1}
            className="rounded border border-err/40 bg-err/10 p-2 outline-none"
          >
            <p className="flex items-start gap-2 break-words font-medium text-err [overflow-wrap:anywhere]">
              <Icon name="warning" className="mt-0.5 shrink-0" />
              {errorMessage()}
            </p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          {(phase === "preparing" || phase === "ready") && (
            <button
              ref={cancelRef}
              type="button"
              data-testid="drain-cancel"
              onClick={onClose}
              className={NEUTRAL_BUTTON}
            >
              Cancel
            </button>
          )}
          {phase === "executing" && (
            <button
              type="button"
              data-testid="drain-stop"
              onClick={onCancelDrain}
              disabled={cancelling}
              className={NEUTRAL_BUTTON}
            >
              {cancelling ? "Cancelling…" : "Cancel drain"}
            </button>
          )}
          {(phase === "error" || phase === "summary") && (
            <button type="button" data-testid="drain-close" onClick={onClose} className={NEUTRAL_BUTTON}>
              Close
            </button>
          )}
          {phase === "summary" && (
            <button type="button" data-testid="drain-uncordon" onClick={onUncordon} className={ACCENT_BUTTON}>
              Uncordon…
            </button>
          )}
          {(phase === "error" || (phase === "summary" && summary !== null && summary.state !== "completed")) && (
            <button type="button" data-testid="drain-review" onClick={onReview} className={ACCENT_BUTTON}>
              Review again
            </button>
          )}
          {(phase === "preparing" || phase === "ready" || phase === "executing") && (
            <button
              type="button"
              data-testid="drain-confirm"
              disabled={confirmDisabled}
              onClick={onConfirm}
              aria-describedby={showPreview && blocked ? "drain-counts" : undefined}
              className={DESTRUCTIVE_BUTTON}
            >
              {confirmLabel}
            </button>
          )}
        </div>

        {/* One sr-only polite live region (ui-ux §6) — pod rows / clock not live. */}
        <div data-testid="drain-live" role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {live}
        </div>
      </div>
    </div>
  );
}