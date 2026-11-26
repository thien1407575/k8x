/**
 * CS-24 24-2 — `SecretSection`: the Secret data section of the object panel
 * (ui-ux §2.2–2.5; feature B6–B13, B28; OQ-24-19..25). Masked by default;
 * ONE audited reveal per key through `useSecretReveal` (`secret_reveal`);
 * no reveal-all control exists. DOM contract frozen by `SecretSection.test.tsx`:
 *
 * - root `secret-section`; loading `secret-section-loading` (aria-busy);
 *   type chip = `secretType`; empty "No data keys in this Secret.";
 *   `secret-section-truncated`; `secret-refresh`; panel error
 *   `secret-section-error` (+ `secret-section-retry` for non-403/404);
 * - row `secret-row-<key>`: `secret-mask` (masked only), "<n> bytes",
 *   `secret-reveal` ("Reveal"/"Hide"), `secret-copy` (aria-disabled until
 *   revealed, hint via aria-describedby), `secret-value` (revealed only,
 *   TEXT node), `secret-status` (Revealing… / binary / too large / errors).
 *
 * Re-mask on unmount, object switch, Refresh, refreshToken, stale/disconnect
 * and 30 s per key; a reveal resolving after any mask event is dropped
 * (generation guard in the hook). Values render as text only — never HTML,
 * never in a tooltip/attribute; server error text is never echoed.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ResourceRef, SecretKeys } from "../../../lib/bindings";
import { copyText } from "../../../lib/clipboard";
import type { CopyValue, LoadSecretKeys, RevealSecret } from "../../../lib/configData/types";
import { panelErrorText } from "../../../lib/configData/errors";
import { useSecretReveal, type RevealState } from "../../../lib/configData/useSecretReveal";
import { displayText } from "../../../lib/inspect/inspect";
import Icon from "../../icons/Icon";
import IconButton from "../../icons/IconButton";

export type SecretSectionProps = {
  clusterId: string;
  target: ResourceRef;
  loadKeys: LoadSecretKeys;
  revealSecret: RevealSecret;
  copy?: CopyValue;
  /** Change = reload keys AND re-mask every value. */
  refreshToken?: number;
  /** true = stale/disconnected: re-mask at once, data dimmed. */
  stale?: boolean;
  /** CS-34-1c (additive): inside an `InspectorSection` — no inner heading, type
   *  chip or Refresh (the frame header owns them; its Refresh bumps `refreshToken`). */
  embedded?: boolean;
};

/** Load state tagged with the target key it belongs to (ObjectBody pattern):
 *  a target switch renders loading IMMEDIATELY — never the old keys/values. */
type KeysState =
  | { key: string; phase: "loading" }
  | { key: string; phase: "error"; error: unknown }
  | { key: string; phase: "ok"; data: SecretKeys };

const BTN_CLASS = "rounded border border-border bg-panel px-2 py-0.5 text-fg hover:text-accent aria-disabled:opacity-50";

/**
 * The mask/value + size + Reveal/Hide + Copy controls of ONE Secret key.
 * Shared by `SecretSection` (object panel) and `InspectorPodConfig` (pod env
 * `secretKeyRef` rows) — the frozen testids are identical in both places.
 * The value is a React TEXT node (no HTML, no auto-link, no attribute).
 */
export function SecretValueRow({
  keyName,
  byteLen,
  st,
  onToggle,
  onCopy,
  copyStatus,
  idPrefix,
}: {
  keyName: string;
  /** Decoded size from the list DTO (never derived from a revealed value). */
  byteLen: number;
  st: RevealState;
  onToggle: () => void;
  onCopy: () => void;
  copyStatus: "Copied" | "Copy failed" | null;
  idPrefix: string;
}) {
  const revealed = st.status === "revealed";
  const revealing = st.status === "revealing";
  const copyDisabled = !revealed;
  const hintId = `${idPrefix}-copy-hint-${keyName}`;
  return (
    <>
      {revealed ? (
        <span data-testid="secret-value" className="mono min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">
          {st.value}
        </span>
      ) : (
        <span data-testid="secret-mask" className="mono shrink-0 text-muted">
          <span aria-hidden="true">••••••••</span>
          <span className="sr-only">hidden, {byteLen} bytes</span>
        </span>
      )}
      <span className="mono shrink-0 tabular-nums text-muted">{byteLen} bytes</span>
      {/* One persistent node: the label toggles, focus stays (ui-ux §5). */}
      <button
        type="button"
        data-testid="secret-reveal"
        aria-label={`${revealed ? "Hide" : "Reveal"} ${keyName}`}
        aria-disabled={revealing ? true : undefined}
        onClick={onToggle}
        className={BTN_CLASS}
      >
        {revealed ? "Hide" : "Reveal"}
      </button>
      <IconButton
        icon="copy"
        label={`Copy ${keyName}`}
        data-testid="secret-copy"
        aria-disabled={copyDisabled ? true : undefined}
        aria-describedby={copyDisabled ? hintId : undefined}
        onClick={onCopy}
        className="aria-disabled:opacity-50"
      />
      {copyDisabled && (
        <span id={hintId} className="sr-only">
          {st.outcome !== undefined ? "No text value to copy" : "Reveal the value first to copy it"}
        </span>
      )}
      {(revealing || st.status === "error") && (
        <span
          data-testid="secret-status"
          role={revealing ? "status" : undefined}
          className={
            st.status === "error" && st.outcome === undefined
              ? "inline-flex items-center gap-1 text-err"
              : "inline-flex items-center gap-1 text-muted"
          }
        >
          {revealing && "Revealing…"}
          {st.status === "error" && st.outcome !== undefined && (
            <>
              <Icon name="warning" className="shrink-0" />
              <span>
                {st.outcome === "binary" ? "binary" : "too large"}, {st.byteLen} bytes
              </span>
            </>
          )}
          {st.status === "error" && st.outcome === undefined && (
            <>
              <Icon name="warning" className="shrink-0" />
              <span>{st.error}</span>
            </>
          )}
        </span>
      )}
      {copyStatus !== null && (
        <span role="status" className={copyStatus === "Copied" ? "text-ok" : "text-err"}>
          {copyStatus}
        </span>
      )}
    </>
  );
}

export default function SecretSection({
  clusterId,
  target,
  loadKeys,
  revealSecret,
  copy = copyText,
  refreshToken,
  stale,
  embedded,
}: SecretSectionProps) {
  const { namespace, name } = target;
  const key = JSON.stringify([clusterId, target.group, target.version, target.resource, namespace ?? null, name]);
  const [state, setState] = useState<KeysState>({ key, phase: "loading" });
  // Bumped by the section Refresh button / Retry (reloads the keys only).
  const [tick, setTick] = useState(0);
  const [copyStatus, setCopyStatus] = useState<Record<string, "Copied" | "Copy failed">>({});
  // Latest loader without making it an effect dependency (inline closures).
  const loadRef = useRef(loadKeys);
  loadRef.current = loadKeys;
  const runRef = useRef(0);

  const { state: revealState, reveal, mask, maskAll } = useSecretReveal(target, { clusterId, revealSecret });

  useEffect(() => {
    const run = ++runRef.current;
    setState({ key, phase: "loading" });
    setCopyStatus({});
    loadRef.current(clusterId, namespace ?? "", name).then(
      (data) => {
        if (runRef.current !== run) return;
        setState({ key, phase: "ok", data });
      },
      (err: unknown) => {
        if (runRef.current !== run) return;
        setState({ key, phase: "error", error: err });
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [clusterId, key, namespace, name, refreshToken, tick]);

  // refreshToken change / stale=true = mask event (B28): re-mask at once.
  // Stale keeps the data dimmed (no reload); a token change also reloads
  // through the load effect above. Skipped on mount (nothing revealed yet)
  // so a reveal started before passive effects flush is not discarded.
  const maskSignal = `${refreshToken ?? 0}|${stale === true ? 1 : 0}`;
  const prevMaskSignalRef = useRef(maskSignal);
  useEffect(() => {
    if (prevMaskSignalRef.current === maskSignal) return;
    prevMaskSignalRef.current = maskSignal;
    maskAll();
    setCopyStatus({});
  }, [maskSignal, maskAll]);

  // ONE persistent polite live region at section level (ui-ux §6); it
  // outlives rows. Identical messages re-announce by clearing first.
  const [live, setLive] = useState("");
  const announce = (msg: string): void => {
    setLive("");
    void Promise.resolve().then(() => setLive(msg));
  };
  const prevRef = useRef<Record<string, RevealState>>({});
  useEffect(() => {
    const prev = prevRef.current;
    for (const [k, st] of Object.entries(revealState)) {
      const p = prev[k];
      if (st.status === "revealed" && p?.status !== "revealed") {
        announce(`${k} revealed. It will be hidden in 30 seconds.`);
      } else if (st.status === "error" && p?.status !== "error" && st.error !== undefined) {
        announce(st.error);
      } else if (st.status === "masked" && p?.status === "revealed") {
        announce(`${k} hidden.`);
      }
    }
    for (const [k, p] of Object.entries(prev)) {
      if (p.status === "revealed" && revealState[k] === undefined) announce(`${k} hidden.`);
    }
    prevRef.current = revealState;
  }, [revealState]);

  // Retarget renders loading IMMEDIATELY (before the effect runs).
  const current: KeysState = state.key === key ? state : { key, phase: "loading" };
  const loading = current.phase === "loading";

  const onRefresh = (): void => {
    if (loading) return;
    maskAll();
    setTick((t) => t + 1);
  };

  const onToggle = (k: string): void => {
    const st = revealState[k];
    if (st?.status === "revealing") return; // aria-disabled: activation ignored
    if (st?.status === "revealed") {
      mask(k);
      setCopyStatus((s) => {
        const next = { ...s };
        delete next[k];
        return next;
      });
      return;
    }
    void reveal(k);
  };

  const onCopy = (k: string, st: RevealState): void => {
    if (st.status !== "revealed" || st.value === undefined) return;
    copy(st.value).then(
      () => {
        setCopyStatus((s) => ({ ...s, [k]: "Copied" }));
        announce("Copied");
      },
      () => {
        setCopyStatus((s) => ({ ...s, [k]: "Copy failed" }));
        announce("Copy failed");
      },
    );
  };

  let body: ReactNode;
  if (loading) {
    body = (
      <div data-testid="secret-section-loading" aria-busy="true" className="flex flex-col gap-2 py-2">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
        ))}
      </div>
    );
  } else if (current.phase === "error") {
    const pe = panelErrorText(current.error, "Secret");
    body = (
      <div data-testid="secret-section-error" role="alert" className="rounded border border-err/40 bg-err/10 px-3 py-2">
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          {pe.text}
        </p>
        {!pe.fatal && (
          <div className="mt-2 flex justify-end">
            <button type="button" data-testid="secret-section-retry" onClick={() => setTick((t) => t + 1)} className={BTN_CLASS}>
              Retry
            </button>
          </div>
        )}
      </div>
    );
  } else {
    const data = current.data;
    body = (
      <>
        {data.truncated && (
          <p data-testid="secret-section-truncated" role="status" className="py-1 text-warn">
            Key list truncated — some keys were cut to fit the display bounds.
          </p>
        )}
        {data.keys.length === 0 && <p className="py-1 text-muted">No data keys in this Secret.</p>}
        {data.keys.map((k) => {
          const st = revealState[k.key] ?? { key: k.key, status: "masked" as const };
          return (
            <div
              key={k.key}
              data-testid={`secret-row-${k.key}`}
              className="flex flex-wrap items-center gap-2 border-b border-border py-1.5 last:border-b-0"
            >
              <span className="mono w-36 shrink-0 truncate text-fg" title={k.key}>
                {displayText(k.key)}
              </span>
              <SecretValueRow
                keyName={k.key}
                byteLen={k.byteLen}
                st={st}
                onToggle={() => onToggle(k.key)}
                onCopy={() => onCopy(k.key, st)}
                copyStatus={copyStatus[k.key] ?? null}
                idPrefix="secret"
              />
            </div>
          );
        })}
        <p className="pt-1.5 text-muted">Values are hidden. Reveal one key at a time; every reveal is recorded.</p>
      </>
    );
  }

  return (
    <section
      data-testid="secret-section"
      aria-label="Secret data"
      className={`text-xs ${embedded === true ? "" : "border-b border-border px-3 py-2"} ${stale === true ? "opacity-60" : ""}`}
    >
      <span role="status" aria-live="polite" className="sr-only">
        {live}
      </span>
      {embedded !== true && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Data</h3>
          <div className="flex items-center gap-2">
            {current.phase === "ok" && (
              <span className="mono rounded border border-border bg-panel px-1.5 py-0.5 text-xs text-fg">
                {displayText(current.data.secretType)}
              </span>
            )}
            <IconButton
              icon="refresh"
              label="Refresh"
              data-testid="secret-refresh"
              aria-disabled={loading ? true : undefined}
              onClick={onRefresh}
              className="aria-disabled:opacity-50"
            />
          </div>
        </div>
      )}
      {stale === true && <p className="pb-1 text-muted">stale — revealed values are masked.</p>}
      {body}
    </section>
  );
}