/**
 * CS-33 slice 33-3a — Helm rollback / uninstall confirm dialog (DECISIONS A3
 * plan summary, A8 typed name; ui-ux.md §5/§6). The existing MutationDialog
 * pattern, specialised for Helm:
 *   - `prepare` runs ONCE on mount; the plan view shows the window context,
 *     target revision / chart / status (text only) and the impact summary;
 *   - Confirm calls `execute(confirmId, typedName | null)` once (single-use
 *     ticket; double clicks ignored). `busy` does NOT consume the ticket, so
 *     Confirm can be pressed again; `failed` / `error` leave only Close;
 *   - uninstall (`typedNameRequired`) is an `alertdialog`: the typed-name field
 *     is focused and Confirm stays disabled until the EXACT release name;
 *   - Cancel / Escape close without executing; late results after unmount are
 *     dropped.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { HelmExecuteResult, HelmPrepareResult, ReleaseRef } from "../../lib/api";
import { defaultHelmApi, reasonTitle, type HelmApi } from "../../lib/helm/helm";
import { UnavailableBox } from "./ReleasesTable";

export type RollbackDialogProps = {
  clusterId: string;
  action: "rollback" | "uninstall";
  release: ReleaseRef;
  /** Rollback target. */
  revision?: number;
  api?: Pick<HelmApi, "prepare" | "execute">;
  /** Cancel / Close. */
  onClose: () => void;
  /** After a succeeded execute (refresh the list). */
  onDone?: () => void;
};

type Prepared =
  | { state: "loading" }
  | Extract<HelmPrepareResult, { state: "ready" | "unavailable" }>
  | { state: "error"; message: string };

type Outcome =
  | { state: "succeeded" }
  | { state: "failed"; text: string }
  | { state: "busy"; text: string }
  | { state: "error"; text: string };

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-3 py-1 text-muted hover:text-fg disabled:opacity-50";
const ACCENT_BUTTON = "rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:bg-accent/20 disabled:opacity-50";
const DESTRUCTIVE_BUTTON = "rounded border border-err/40 bg-err/10 px-3 py-1 text-err hover:bg-err/20 disabled:opacity-50";

export default function RollbackDialog({
  clusterId,
  action,
  release,
  revision,
  api = defaultHelmApi,
  onClose,
  onDone,
}: RollbackDialogProps): ReactElement {
  const [prepared, setPrepared] = useState<Prepared>({ state: "loading" });
  const [executing, setExecuting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [typed, setTyped] = useState("");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const typedRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);
  const startedRef = useRef(false);
  const executingRef = useRef(false);
  const initRef = useRef({ clusterId, action, release, revision, api });
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // Prepare exactly once.
  useEffect(() => {
    mountedRef.current = true;
    if (!startedRef.current) {
      startedRef.current = true;
      const i = initRef.current;
      i.api
        .prepare(i.clusterId, {
          action: i.action,
          release: i.release,
          revision: i.action === "rollback" ? (i.revision ?? null) : null,
        })
        .then(
          (res) => {
            if (mountedRef.current) setPrepared(res);
          },
          (err: unknown) => {
            if (mountedRef.current) {
              setPrepared({ state: "error", message: err instanceof Error ? err.message : "Helm request failed" });
            }
          },
        );
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const ready = prepared.state === "ready";
  const typedRequired = prepared.state === "ready" && prepared.plan.typedNameRequired;

  // Focus: the typed-name field when required, else Cancel.
  useEffect(() => {
    if (!ready) return;
    if (typedRequired) typedRef.current?.focus();
    else cancelRef.current?.focus();
  }, [ready, typedRequired]);

  const consumed = outcome !== null && outcome.state !== "busy";
  const nameOk = !typedRequired || typed === release.name;
  const canConfirm = ready && nameOk && !executing && !consumed;

  const confirm = (): void => {
    if (prepared.state !== "ready" || !canConfirm || executingRef.current) return;
    executingRef.current = true;
    setExecuting(true);
    setOutcome(null);
    const finish = (o: Outcome): void => {
      executingRef.current = false;
      if (!mountedRef.current) return;
      setExecuting(false);
      setOutcome(o);
      if (o.state === "succeeded") onDoneRef.current?.();
    };
    const plan = prepared.plan;
    api.execute(clusterId, plan.confirmId, plan.typedNameRequired ? typed : null).then(
      (res: HelmExecuteResult) => {
        if (res.state === "succeeded") finish({ state: "succeeded" });
        else if (res.state === "busy") finish({ state: "busy", text: res.hint });
        else finish({ state: "failed", text: `${reasonTitle(res.reason)} — ${res.hint}` });
      },
      (err: unknown) => finish({ state: "error", text: err instanceof Error ? err.message : "Helm request failed" }),
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (!executing) onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = Array.from(containerRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === containerRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const title =
    action === "rollback"
      ? `Roll back ${release.name} to revision ${revision ?? "?"}?`
      : `Uninstall ${release.name}?`;
  const destructive = prepared.state === "ready" && prepared.plan.risk === "destructive";
  const closeLabel = consumed ? "Close" : "Cancel";

  const planView = (): ReactElement | null => {
    if (prepared.state !== "ready") return null;
    const { plan } = prepared;
    const s = plan.summary;
    const kinds = s.byKind.map(([kind, n]) => `${n} ${kind}`).join(", ");
    return (
      <div className="space-y-2 text-sm">
        <p data-testid="helm-dialog-context" className="text-muted">
          {`Cluster context: ${plan.context}`}
        </p>
        {plan.toRevision !== null && (
          <p data-testid="helm-dialog-revision" className="text-fg">
            {`Target revision: ${plan.toRevision}`}
          </p>
        )}
        {(plan.toChart !== null || plan.toStatus !== null) && (
          <p data-testid="helm-dialog-chart" className="text-fg">
            {`Chart ${plan.toChart ?? "?"} (status ${plan.toStatus ?? "?"})`}
          </p>
        )}
        <p data-testid="helm-dialog-summary" className="text-muted">
          {`${s.total} objects${kinds === "" ? "" : ` (${kinds})`}; ${s.outsideNamespace} outside the release namespace; ${s.clusterScoped} cluster-scoped.`}
        </p>
        {s.rbac && (
          <p data-testid="helm-dialog-rbac" role="alert" className="text-warn">
            Includes RBAC objects (Role / ClusterRole / bindings): access rules will change.
          </p>
        )}
        {s.uninspected > 0 && (
          <p data-testid="helm-dialog-uninspected" className="text-warn">
            {`${s.uninspected} documents could not be inspected; the summary may be incomplete.`}
          </p>
        )}
        {plan.typedNameRequired && (
          <label className="block text-muted">
            {`Type ${release.name} to confirm`}
            <input
              ref={typedRef}
              data-testid="helm-dialog-typed"
              value={typed}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirm();
                }
              }}
              className="mt-1 w-full rounded border border-border bg-bg2 px-2 py-0.5 text-fg"
            />
          </label>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70">
      <div
        ref={containerRef}
        data-testid="helm-dialog"
        role={action === "uninstall" ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="w-120 max-w-full space-y-3 rounded border border-border bg-panel p-4 shadow-lg"
      >
        <h2 className="text-base font-medium text-fg">{title}</h2>
        {prepared.state === "loading" && (
          <div data-testid="helm-loading" role="status" aria-busy="true" className="text-sm text-muted">
            Planning…
          </div>
        )}
        {prepared.state === "unavailable" && <UnavailableBox reason={prepared.reason} hint={prepared.hint} />}
        {prepared.state === "error" && (
          <p role="alert" className="text-sm text-err">
            {prepared.message}
          </p>
        )}
        {planView()}
        {outcome !== null && (
          <p
            data-testid="helm-dialog-result"
            data-state={outcome.state}
            role={outcome.state === "succeeded" ? "status" : "alert"}
            className={`text-sm ${outcome.state === "succeeded" ? "text-ok" : "text-err"}`}
          >
            {outcome.state === "succeeded"
              ? action === "rollback"
                ? "Rollback submitted."
                : "Uninstall submitted."
              : outcome.text}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            ref={cancelRef}
            data-testid="helm-dialog-cancel"
            disabled={executing}
            onClick={onClose}
            className={NEUTRAL_BUTTON}
          >
            {closeLabel}
          </button>
          {ready && !consumed && (
            <button
              type="button"
              data-testid="helm-dialog-confirm"
              disabled={!canConfirm}
              onClick={confirm}
              className={destructive ? DESTRUCTIVE_BUTTON : ACCENT_BUTTON}
            >
              {executing ? (action === "rollback" ? "Rolling back…" : "Uninstalling…") : action === "rollback" ? "Roll back" : "Uninstall"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
