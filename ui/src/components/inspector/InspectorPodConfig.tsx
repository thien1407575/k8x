/**
 * CS-24 24-2 — `InspectorPodConfig`: the pod detail "Config & env" section
 * (ui-ux §2.6/§3; feature B14–B22, B28, B29, B32; OQ-24-20/-21). Collapsed by
 * default; the FIRST expand fetches `resource_pod_config_refs` once (0 calls
 * before). DOM contract frozen by `InspectorPodConfig.test.tsx`:
 *
 * - root `pod-config`; toggle `pod-config-toggle` (a real
 *   `<button aria-expanded aria-controls>`, not `<details>`); body
 *   `pod-config-body` only while expanded; loading `pod-config-loading`;
 *   `pod-config-refresh`; `pod-config-truncated`; `pod-config-empty`;
 *   panel error `pod-config-error` (+ `pod-config-retry`);
 * - env row `pod-env-<container>-<name>`: name, source "<object> / <key>",
 *   `pod-env-value` / `pod-env-truncated-badge` / `pod-env-status`; secret
 *   refs reuse the shared `SecretValueRow` (`secret-mask` / `secret-reveal` /
 *   `secret-copy` / `secret-value` / `secret-status`);
 * - envFrom `pod-envfrom-<container>-<object>`, volume `pod-volume-<volume>`:
 *   key lists (names only), "optional, not found", and ONE
 *   `pod-open-<kind>-<object>` "Open in inspector" button per distinct
 *   (kind, object) — absent without `onShowResource`.
 *
 * Collapse = unmount for reveal state (B29): every value re-masks, no value
 * stays in the DOM; the cached masked refs are reused on re-expand (no new
 * fetch). Section Refresh refetches + re-masks; refreshToken / stale re-mask
 * only. Reveal target = {group:"", version:"v1", resource:"secrets",
 * namespace: <pod ns>, name: EnvRef.object}, key = EnvRef.key (ruling 13).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConfigKind, EnvRef, PodConfigRefs, ResourceRef } from "../../lib/bindings";
import { copyText } from "../../lib/clipboard";
import type { CopyValue, LoadPodConfigRefs, RevealSecret, ShowResource } from "../../lib/configData/types";
import { panelErrorText, refStatusText } from "../../lib/configData/errors";
import { useSecretReveal } from "../../lib/configData/useSecretReveal";
import { displayText } from "../../lib/inspect/inspect";
import Icon from "../icons/Icon";
import IconButton from "../icons/IconButton";
import { SecretValueRow } from "./object/SecretSection";

export type InspectorPodConfigProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadRefs: LoadPodConfigRefs;
  revealSecret: RevealSecret;
  copy?: CopyValue;
  onShowResource?: ShowResource;
  /** Change = re-mask every value (pod panel Refresh); no refetch. */
  refreshToken?: number;
  /** true = stale/disconnected: re-mask at once. */
  stale?: boolean;
  /**
   * CS-34-1b (additive): the panel header Refresh is the only one, so the inner
   * Refresh is hidden and a `refreshToken` change re-fetches (and re-masks)
   * instead of only re-masking. Absent = today's behaviour.
   */
  embedded?: boolean;
};

const BTN_CLASS = "rounded border border-border bg-panel px-2 py-0.5 text-fg hover:text-accent aria-disabled:opacity-50";

const kindLabel = (kind: ConfigKind): string => (kind === "configMap" ? "ConfigMap" : "Secret");
const kindGvr = (kind: ConfigKind): string => (kind === "configMap" ? "v1/configmaps" : "v1/secrets");

/** One secret `secretKeyRef` env row: its OWN `useSecretReveal` against the
 *  pod-namespace target. Collapse unmounts the row ⇒ the hook's unmount mask
 *  event drops every value and any late response (B29). `maskSignal` carries
 *  the section-level mask events (Refresh / refreshToken / stale). */
function PodSecretEnvRow({
  clusterId,
  namespace,
  envRef,
  byteLen,
  revealSecret,
  copy,
  maskSignal,
}: {
  clusterId: string;
  namespace: string;
  envRef: EnvRef;
  byteLen: number;
  revealSecret: RevealSecret;
  copy: CopyValue;
  maskSignal: string;
}) {
  const target = useMemo<ResourceRef>(
    () => ({ group: "", version: "v1", resource: "secrets", namespace, name: envRef.object }),
    [namespace, envRef.object],
  );
  const { state, reveal, mask, maskAll } = useSecretReveal(target, { clusterId, revealSecret });
  const [copyStatus, setCopyStatus] = useState<"Copied" | "Copy failed" | null>(null);
  // Skipped on mount (nothing revealed yet): a mount-time maskAll could
  // discard a reveal started before passive effects flush.
  const prevMaskSignalRef = useRef(maskSignal);
  useEffect(() => {
    if (prevMaskSignalRef.current === maskSignal) return;
    prevMaskSignalRef.current = maskSignal;
    maskAll();
    setCopyStatus(null);
  }, [maskSignal, maskAll]);
  const st = state[envRef.key] ?? { key: envRef.key, status: "masked" as const };

  const onToggle = (): void => {
    if (st.status === "revealing") return;
    if (st.status === "revealed") {
      mask(envRef.key);
      setCopyStatus(null);
      return;
    }
    void reveal(envRef.key);
  };
  const onCopy = (): void => {
    if (st.status !== "revealed" || st.value === undefined) return;
    copy(st.value).then(
      () => setCopyStatus("Copied"),
      () => setCopyStatus("Copy failed"),
    );
  };

  return (
    <SecretValueRow
      keyName={envRef.key}
      byteLen={byteLen}
      st={st}
      onToggle={onToggle}
      onCopy={onCopy}
      copyStatus={copyStatus}
      idPrefix={`pod-${envRef.container}-${envRef.name}`}
    />
  );
}

/** "Open in inspector" — ONE button per distinct (kind, object) across
 *  envFrom + volumes (the frozen testid must stay unique). */
function OpenButton({
  kind,
  object,
  namespace,
  onShowResource,
}: {
  kind: ConfigKind;
  object: string;
  namespace: string;
  onShowResource: ShowResource;
}) {
  return (
    <button
      type="button"
      data-testid={`pod-open-${kind}-${object}`}
      onClick={() => onShowResource({ gvr: kindGvr(kind), namespace, select: object })}
      className="text-accent hover:underline"
    >
      Open in inspector
    </button>
  );
}

/** Key list / status line of an envFrom or volume ref (names only, never
 *  values; `optional` + notFound reads "optional, not found" — C7). */
function KeyListText({ keys, kind, optional }: { keys: PodConfigRefs["envFrom"][number]["keys"]; kind: ConfigKind; optional: boolean }) {
  if (keys.type === "keys") {
    return (
      <span className="mono min-w-0 [overflow-wrap:anywhere] text-muted">
        keys: {keys.keys.join(", ")}
        {keys.truncated && (
          <span data-testid="pod-keys-truncated-badge" className="ml-1 text-warn">
            (truncated)
          </span>
        )}
      </span>
    );
  }
  return <span className="text-muted">{refStatusText(keys.type, kind, optional)}</span>;
}

export default function InspectorPodConfig({
  clusterId,
  namespace,
  pod,
  loadRefs,
  revealSecret,
  copy = copyText,
  onShowResource,
  refreshToken,
  stale,
  embedded,
}: InspectorPodConfigProps) {
  const [expanded, setExpanded] = useState(false);
  const [refs, setRefs] = useState<PodConfigRefs | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Bumped by the section Refresh / Retry: refetch AND re-mask.
  const [tick, setTick] = useState(0);
  const fetchedTickRef = useRef(-1);
  const runRef = useRef(0);
  const loadRef = useRef(loadRefs);
  loadRef.current = loadRefs;

  // A different pod/cluster drops the cached refs entirely.
  const podKey = JSON.stringify([clusterId, namespace, pod]);
  useEffect(() => {
    setRefs(null);
    setError(null);
    fetchedTickRef.current = -1;
  }, [podKey]);

  // Lazy fetch (B14): nothing before the first expand; re-expand reuses the
  // cached masked refs (B29); a tick change (Refresh/Retry) refetches.
  // Embedded: the panel Refresh (refreshToken) also refetches; both counters
  // only grow, so their sum changes exactly when either one does.
  const fetchTick = embedded === true ? tick + (refreshToken ?? 0) : tick;
  useEffect(() => {
    if (!expanded) return;
    if (refs !== null && fetchedTickRef.current === fetchTick) return;
    const run = ++runRef.current;
    setLoading(true);
    setError(null);
    loadRef.current(clusterId, namespace, pod).then(
      (r) => {
        if (runRef.current !== run) return;
        setRefs(r);
        fetchedTickRef.current = fetchTick;
        setLoading(false);
      },
      (err: unknown) => {
        if (runRef.current !== run) return;
        setError(err);
        setLoading(false);
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [expanded, fetchTick, clusterId, namespace, pod, refs]);

  // Section-level mask events for the per-row hooks: Refresh (tick),
  // refreshToken (pod panel Refresh) and stale/disconnect (B28).
  const maskSignal = `${refreshToken ?? 0}|${stale === true ? 1 : 0}|${tick}`;

  let body: ReactNode = null;
  if (expanded) {
    if (error !== null) {
      const pe = panelErrorText(error, "Pod");
      body = (
        <div data-testid="pod-config-error" role="alert" className="rounded border border-err/40 bg-err/10 px-3 py-2">
          <p className="flex items-center gap-1 font-medium text-err">
            <Icon name="warning" className="shrink-0" />
            {pe.text}
          </p>
          {!pe.fatal && (
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                data-testid="pod-config-retry"
                onClick={() => setTick((t) => t + 1)}
                className={BTN_CLASS}
              >
                Retry
              </button>
            </div>
          )}
        </div>
      );
    } else if (refs === null) {
      body = (
        <div data-testid="pod-config-loading" aria-busy="true" className="flex flex-col gap-2 py-2">
          <span className="sr-only">Loading…</span>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
          ))}
        </div>
      );
    } else {
      const empty = refs.env.length === 0 && refs.envFrom.length === 0 && refs.volumes.length === 0;
      // ONE Open button per distinct (kind, object): envFrom first, then
      // volumes (the frozen `pod-open-<kind>-<object>` testid must be unique).
      const seen = new Set<string>();
      const markOpen = <T extends { kind: ConfigKind; object: string }>(rows: readonly T[]): Array<T & { showOpen: boolean }> =>
        rows.map((r) => {
          const id = `${r.kind}/${r.object}`;
          const showOpen = !seen.has(id);
          seen.add(id);
          return { ...r, showOpen };
        });
      const envFromRows = markOpen(refs.envFrom);
      const volumeRows = markOpen(refs.volumes);
      const containers: string[] = [];
      for (const r of refs.env) if (!containers.includes(r.container)) containers.push(r.container);

      body = (
        <div className={`flex flex-col gap-2 ${loading || stale === true ? "opacity-60" : ""}`}>
          {refs.truncated && (
            <p data-testid="pod-config-truncated" role="status" className="text-warn">
              Some references were not resolved — limits reached.
            </p>
          )}
          {empty && (
            <p data-testid="pod-config-empty" className="text-muted">
              This pod references no ConfigMaps or Secrets.
            </p>
          )}
          {refs.env.length > 0 && (
            <div>
              <h4 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Environment</h4>
              {containers.map((c) => (
                <div key={c} className="pb-1">
                  <p className="text-muted">container {displayText(c)}</p>
                  {refs.env
                    .filter((r) => r.container === c)
                    .map((r) => (
                      <div
                        key={`${r.name}-${r.object}-${r.key}`}
                        data-testid={`pod-env-${r.container}-${r.name}`}
                        className="flex flex-wrap items-center gap-2 py-1"
                      >
                        <span className="mono font-medium text-fg">{displayText(r.name)}</span>
                        <span className="min-w-0 [overflow-wrap:anywhere] text-muted">
                          {kindLabel(r.kind)} {displayText(r.object)} / {displayText(r.key)}
                        </span>
                        {r.value.type === "value" && (
                          <>
                            <span data-testid="pod-env-value" className="mono min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">
                              {r.value.value}
                            </span>
                            {r.value.truncated && (
                              <span
                                data-testid="pod-env-truncated-badge"
                                className="inline-flex items-center gap-1 rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-warn"
                              >
                                <Icon name="warning" className="shrink-0" />
                                truncated
                              </span>
                            )}
                          </>
                        )}
                        {r.value.type === "notFound" && (
                          <span data-testid="pod-env-status" className="text-muted">
                            {refStatusText("notFound", r.kind, false)}
                          </span>
                        )}
                        {r.value.type === "forbidden" && (
                          <span data-testid="pod-env-status" className="text-err">
                            {refStatusText("forbidden", r.kind, false)}
                          </span>
                        )}
                        {r.value.type === "masked" &&
                          (r.value.binary ? (
                            <span data-testid="pod-env-status" className="text-muted">
                              binary, {r.value.byteLen} bytes
                            </span>
                          ) : (
                            <PodSecretEnvRow
                              clusterId={clusterId}
                              namespace={namespace}
                              envRef={r}
                              byteLen={r.value.byteLen}
                              revealSecret={revealSecret}
                              copy={copy}
                              maskSignal={maskSignal}
                            />
                          ))}
                      </div>
                    ))}
                </div>
              ))}
            </div>
          )}
          {envFromRows.length > 0 && (
            <div>
              <h4 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">envFrom</h4>
              {envFromRows.map((r) => (
                <div
                  key={`${r.container}-${r.kind}-${r.object}`}
                  data-testid={`pod-envfrom-${r.container}-${r.object}`}
                  className="flex flex-wrap items-center gap-2 py-1"
                >
                  <span className="text-muted">
                    {displayText(r.container)} · {kindLabel(r.kind)} {displayText(r.object)}
                  </span>
                  {r.prefix !== "" && <span className="mono text-muted">prefix "{displayText(r.prefix)}"</span>}
                  {r.optional && <span className="text-muted">(optional)</span>}
                  {onShowResource !== undefined && r.showOpen && (
                    <OpenButton kind={r.kind} object={r.object} namespace={namespace} onShowResource={onShowResource} />
                  )}
                  <KeyListText keys={r.keys} kind={r.kind} optional={r.optional} />
                </div>
              ))}
            </div>
          )}
          {volumeRows.length > 0 && (
            <div>
              <h4 className="pb-1 text-xs font-medium uppercase tracking-wide text-faint">Volumes</h4>
              {volumeRows.map((r) => (
                <div key={r.volume} data-testid={`pod-volume-${r.volume}`} className="flex flex-wrap items-center gap-2 py-1">
                  <span className="text-muted">
                    {displayText(r.volume)} · {kindLabel(r.kind)} {displayText(r.object)}
                  </span>
                  {r.optional && <span className="text-muted">(optional)</span>}
                  {onShowResource !== undefined && r.showOpen && (
                    <OpenButton kind={r.kind} object={r.object} namespace={namespace} onShowResource={onShowResource} />
                  )}
                  <KeyListText keys={r.keys} kind={r.kind} optional={r.optional} />
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
  }

  return (
    <section
      data-testid="pod-config"
      aria-label="Config & env"
      className={`text-xs${embedded === true ? "" : " rounded border border-border bg-panel/50 p-2.5"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="pod-config-toggle"
          aria-expanded={expanded}
          aria-controls="pod-config-body"
          onClick={() => setExpanded((e) => !e)}
          className="inline-flex items-center gap-1 font-medium text-fg hover:text-accent"
        >
          <Icon name="chevron-right" className={`shrink-0 ${expanded ? "rotate-90" : ""}`} />
          Config &amp; env
        </button>
        {expanded && embedded !== true && (
          <IconButton
            icon="refresh"
            label="Refresh"
            data-testid="pod-config-refresh"
            aria-disabled={loading ? true : undefined}
            onClick={() => {
              if (!loading) setTick((t) => t + 1);
            }}
            className="aria-disabled:opacity-50"
          />
        )}
      </div>
      {/* Collapse = unmount for reveal state (B29): the body (and every row
          hook) is removed, so no value stays in the DOM; the cached masked
          refs above survive and are reused on re-expand. */}
      {expanded && (
        <div id="pod-config-body" data-testid="pod-config-body" className="pt-2">
          {body}
        </div>
      )}
    </section>
  );
}