/**
 * ClustersSection (CS-37 37-3a, ui-ux.md section 2(b)) — Settings › Clusters.
 * Pure view over the `safe_cluster_list` snapshot; writes go through the two
 * async callbacks (the App/adapter owns IPC). One plain switch per kubeconfig
 * context (no dialog, Q3), the source text, "Reset to auto" when an override
 * exists, and the global auto-detect switch. A failed write reverts (the
 * switch only follows the snapshot) and shows an inline alert. Every string
 * from the backend is rendered as a text node (names are data).
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { sourceText } from "../../lib/safeCluster/sourceText";
import type { SafeClusterEntry, SafeClusterList } from "../../lib/safeCluster/types";
import { LockIcon } from "../statusbar/SafeClusterItem";

export const CLUSTERS_INTRO =
  "Safe cluster blocks every action except read in k8x. It guards against mistakes and is not a security boundary: your credentials and kubectl outside k8x are unchanged.";
export const AUTO_DETECT_LABEL = "Auto-flag clusters named prod/prd";
export const AUTO_DETECT_HINT = "Applies to clusters you have not set by hand.";
export const CLUSTERS_EMPTY = "No clusters found. Add a kubeconfig in Settings › Kubeconfig.";

export type ClustersSectionProps = {
  /** `null` until the first `safe_cluster_list` read lands. */
  list: SafeClusterList | null;
  /** Context whose row gets focus on open (from the bottom item); `null` = none. */
  focusContext: string | null;
  /** `safe = null` resets the override to auto. Rejects with the write error. */
  onSet: (contextName: string, safe: boolean | null) => Promise<void>;
  onSetAutoDetect: (enabled: boolean) => Promise<void>;
};

const SWITCH_CLASS =
  "relative inline-flex h-5 w-[38px] shrink-0 items-center rounded-full border border-border2 outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60";
const LINK_CLASS =
  "rounded text-xs text-accent underline outline-none hover:text-fg focus-visible:ring-1 focus-visible:ring-accent";

function Switch({
  checked,
  label,
  busy,
  onToggle,
  buttonRef,
}: {
  checked: boolean;
  label: string;
  busy: boolean;
  onToggle: () => void;
  buttonRef?: (node: HTMLButtonElement | null) => void;
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      ref={buttonRef}
      aria-checked={checked}
      aria-label={label}
      disabled={busy}
      onClick={onToggle}
      className={`${SWITCH_CLASS} ${checked ? "bg-accent" : "bg-panel2"}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform motion-reduce:transition-none ${
          checked ? "translate-x-[21px] bg-bg" : "translate-x-[3px] bg-muted"
        }`}
      />
    </button>
  );
}

function errorReason(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const message = (err as { message: unknown }).message;
    if (typeof message === "string" && message !== "") return message;
  }
  return "the setting could not be written";
}

export default function ClustersSection({
  list,
  focusContext,
  onSet,
  onSetAutoDetect,
}: ClustersSectionProps): ReactElement {
  /** Rows (or "" for the global switch) with a write in flight. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const switchRefs = useRef(new Map<string, HTMLButtonElement>());
  const focused = useRef<string | null>(null);

  // Focus the requested row's switch once its row exists (ui-ux §2(b)).
  const entries = list?.entries;
  useEffect(() => {
    if (focusContext === null || entries === undefined || focused.current === focusContext) return;
    const node = switchRefs.current.get(focusContext);
    if (node === undefined) return;
    focused.current = focusContext;
    if (typeof node.scrollIntoView === "function") node.scrollIntoView({ block: "nearest" });
    node.focus();
  }, [focusContext, entries]);

  async function run(key: string, write: () => Promise<void>, message: string): Promise<void> {
    setBusy((prev) => new Set(prev).add(key));
    setError(null);
    try {
      await write();
      setAnnounce(message);
    } catch (err: unknown) {
      setError(`Could not save. ${errorReason(err)}. Try again.`);
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  function renderRow(entry: SafeClusterEntry, listInvalid: boolean): ReactElement {
    const { contextName, state } = entry;
    const hasOverride = state.source.kind === "manualOn" || state.source.kind === "manualOff";
    const rowBusy = busy.has(contextName);
    const isFocusRow = focusContext === contextName;
    return (
      <li
        key={contextName}
        data-testid={`safe-cluster-row-${contextName}`}
        className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded border px-2 py-1.5 ${
          isFocusRow ? "border-accent border-l-[3px]" : "border-border"
        }`}
      >
        <span className="inline-flex w-3 shrink-0 justify-center text-info">{state.safe && <LockIcon />}</span>
        <span className="mono min-w-0 flex-1 text-sm text-fg [overflow-wrap:anywhere]">{contextName}</span>
        <span className="text-xs text-muted">{sourceText(state)}</span>
        {hasOverride && !listInvalid && (
          <button
            type="button"
            aria-label={`Reset ${contextName} to auto`}
            disabled={rowBusy}
            className={LINK_CLASS}
            onClick={() => void run(contextName, () => onSet(contextName, null), `${contextName}: reset to auto`)}
          >
            Reset to auto
          </button>
        )}
        <span className="inline-flex items-center gap-2">
          <span className="w-7 text-right text-xs text-muted">{state.safe ? "On" : "Off"}</span>
          <Switch
            checked={state.safe}
            label={`Safe cluster for ${contextName}`}
            busy={rowBusy || listInvalid}
            buttonRef={(node) => {
              if (node === null) switchRefs.current.delete(contextName);
              else switchRefs.current.set(contextName, node);
            }}
            onToggle={() =>
              void run(
                contextName,
                () => onSet(contextName, !state.safe),
                `${contextName}: safe cluster ${state.safe ? "off" : "on"}`,
              )
            }
          />
        </span>
      </li>
    );
  }

  return (
    <section data-testid="settings-clusters" aria-labelledby="settings-clusters-heading" className="flex flex-col gap-2">
      <h3 id="settings-clusters-heading" tabIndex={-1} className="text-sm font-semibold text-fg">
        Clusters
      </h3>
      <p className="max-w-[60ch] text-xs text-muted">{CLUSTERS_INTRO}</p>
      {list === null ? (
        <p role="status" className="text-xs text-faint">
          Loading clusters…
        </p>
      ) : (
        <>
          {list.configInvalid && (
            <p role="alert" className="text-xs text-err">
              The safe cluster settings in settings.json are invalid, so every cluster is read-only. Fix settings.json
              to change them.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm text-fg">{AUTO_DETECT_LABEL}</span>
            <span className="inline-flex items-center gap-2">
              <span className="w-7 text-right text-xs text-muted">{list.autoDetect ? "On" : "Off"}</span>
              <Switch
                checked={list.autoDetect}
                label={AUTO_DETECT_LABEL}
                busy={busy.has("") || list.configInvalid}
                onToggle={() =>
                  void run(
                    "",
                    () => onSetAutoDetect(!list.autoDetect),
                    `Auto-flag clusters named prod/prd: ${list.autoDetect ? "off" : "on"}`,
                  )
                }
              />
            </span>
            <span className="text-xs text-faint">{AUTO_DETECT_HINT}</span>
          </div>
          {list.entries.length === 0 ? (
            <p className="text-xs text-faint">{CLUSTERS_EMPTY}</p>
          ) : (
            <ul className="flex flex-col gap-1">{list.entries.map((entry) => renderRow(entry, list.configInvalid))}</ul>
          )}
        </>
      )}
      {error !== null && (
        <p data-testid="safe-cluster-error" role="alert" className="text-xs text-err [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
    </section>
  );
}
