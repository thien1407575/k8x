/**
 * CS-34-4b — pod "Environment" section body (ui-ux §3.1a; design.md 34-4a/4b).
 * Resolved variables per container from `resource_pod_environment`, one source
 * line per row, Missing / Forbidden / Unresolved chips, envFrom issue rows and
 * "Mounted as files". Fetches on mount (the section body is unmounted while the
 * section is closed, which also re-masks every revealed value).
 *
 * Secret values NEVER arrive in the payload (`masked` = length only). A Secret
 * row reveals through its own `useSecretReveal` against
 * `{group:"", version:"v1", resource:"secrets", namespace, name: object}` with
 * the SOURCE key; the value is fetched only on Reveal and re-masks on
 * `refreshToken` / `stale` / unmount (CS-24 rules unchanged).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConfigKind, ContainerEnv, EnvVarRow, PodEnvironment, ResourceRef } from "../../lib/bindings";
import { copyText } from "../../lib/clipboard";
import type { CopyValue, RevealSecret, ShowResource } from "../../lib/configData/types";
import { panelErrorText } from "../../lib/configData/errors";
import { useSecretReveal } from "../../lib/configData/useSecretReveal";
import { displayText } from "../../lib/inspect/inspect";
import Icon from "../icons/Icon";
import { SecretValueRow } from "./object/SecretSection";

export type LoadPodEnvironment = (clusterId: string, namespace: string, pod: string) => Promise<PodEnvironment>;

export type InspectorEnvironmentProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadEnvironment: LoadPodEnvironment;
  revealSecret: RevealSecret;
  copy?: CopyValue;
  onShowResource?: ShowResource;
  /** Change = refetch + re-mask (panel Refresh). */
  refreshToken?: number;
  /** true = stale/disconnected: re-mask at once. */
  stale?: boolean;
};

const BTN_CLASS = "rounded border border-border bg-panel px-2 py-0.5 text-fg hover:text-accent aria-disabled:opacity-50";
const CHIP_WARN = "inline-flex items-center gap-1 rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-warn";
const CHIP_ERR = "inline-flex items-center gap-1 rounded border border-err/40 bg-err/10 px-1.5 py-0.5 text-err";

const kindLabel = (kind: ConfigKind): string => (kind === "configMap" ? "ConfigMap" : "Secret");
const kindGvr = (kind: ConfigKind): string => (kind === "configMap" ? "v1/configmaps" : "v1/secrets");
const containerKindLabel = (c: ContainerEnv): string => (c.kind === "main" ? "" : ` (${c.kind})`);

/** (kind, object, key, optional) of the config object a row reads, if any. */
function refOf(row: EnvVarRow): { kind: ConfigKind; object: string; key: string; optional: boolean } | null {
  const s = row.source;
  if (s.type === "configMapKey") return { kind: "configMap", object: s.object, key: s.key, optional: s.optional };
  if (s.type === "secretKey") return { kind: "secret", object: s.object, key: s.key, optional: s.optional };
  if (s.type === "envFrom") return { kind: s.kind, object: s.object, key: s.key, optional: s.optional };
  return null;
}

function OpenLink({
  kind,
  object,
  namespace,
  onShowResource,
}: {
  kind: ConfigKind;
  object: string;
  namespace: string;
  onShowResource?: ShowResource;
}) {
  if (onShowResource === undefined) return <span className="mono">{displayText(object)}</span>;
  return (
    <button
      type="button"
      data-testid={`env-open-${kind}-${object}`}
      onClick={() => onShowResource({ gvr: kindGvr(kind), namespace, select: object })}
      className="mono text-accent hover:underline"
    >
      {displayText(object)} →
    </button>
  );
}

function SourceLine({
  row,
  namespace,
  onShowResource,
}: {
  row: EnvVarRow;
  namespace: string;
  onShowResource?: ShowResource;
}) {
  const s = row.source;
  const ref = refOf(row);
  let content: ReactNode;
  if (s.type === "literal") content = "Value in pod spec";
  else if (s.type === "field") content = <>fieldRef <span className="mono">{displayText(s.path)}</span></>;
  else if (s.type === "resourceField") {
    content = (
      <>
        resourceFieldRef <span className="mono">{displayText(s.resource)}</span> ({displayText(s.container)})
      </>
    );
  } else if (ref !== null) {
    content = (
      <>
        {s.type === "envFrom" ? "envFrom " : ""}
        {kindLabel(ref.kind)}{" "}
        <OpenLink kind={ref.kind} object={ref.object} namespace={namespace} onShowResource={onShowResource} /> · key{" "}
        <span className="mono">{displayText(ref.key)}</span>
        {s.type === "envFrom" && s.prefix !== "" && (
          <>
            {" "}
            · prefix <span className="mono">{displayText(s.prefix)}</span>
          </>
        )}
      </>
    );
  }
  return (
    <p data-testid="env-source" className="min-w-0 break-words text-muted">
      {content}
    </p>
  );
}

/** One Secret-sourced row: its OWN reveal hook (unmount drops every value). */
function SecretVarValue({
  clusterId,
  namespace,
  object,
  keyName,
  byteLen,
  revealSecret,
  copy,
  maskSignal,
  idPrefix,
}: {
  clusterId: string;
  namespace: string;
  object: string;
  keyName: string;
  byteLen: number;
  revealSecret: RevealSecret;
  copy: CopyValue;
  maskSignal: string;
  idPrefix: string;
}) {
  const target = useMemo<ResourceRef>(
    () => ({ group: "", version: "v1", resource: "secrets", namespace, name: object }),
    [namespace, object],
  );
  const { state, reveal, mask, maskAll } = useSecretReveal(target, { clusterId, revealSecret });
  const [copyStatus, setCopyStatus] = useState<"Copied" | "Copy failed" | null>(null);
  const prevSignalRef = useRef(maskSignal);
  useEffect(() => {
    if (prevSignalRef.current === maskSignal) return;
    prevSignalRef.current = maskSignal;
    maskAll();
    setCopyStatus(null);
  }, [maskSignal, maskAll]);
  const st = state[keyName] ?? { key: keyName, status: "masked" as const };
  return (
    <SecretValueRow
      keyName={keyName}
      byteLen={byteLen}
      st={st}
      onToggle={() => {
        if (st.status === "revealing") return;
        if (st.status === "revealed") {
          mask(keyName);
          setCopyStatus(null);
          return;
        }
        void reveal(keyName);
      }}
      onCopy={() => {
        if (st.status !== "revealed" || st.value === undefined) return;
        copy(st.value).then(
          () => setCopyStatus("Copied"),
          () => setCopyStatus("Copy failed"),
        );
      }}
      copyStatus={copyStatus}
      idPrefix={idPrefix}
    />
  );
}

function VarRow({
  container,
  row,
  clusterId,
  namespace,
  revealSecret,
  copy,
  onShowResource,
  maskSignal,
}: {
  container: string;
  row: EnvVarRow;
  clusterId: string;
  namespace: string;
  revealSecret: RevealSecret;
  copy: CopyValue;
  onShowResource?: ShowResource;
  maskSignal: string;
}) {
  const v = row.value;
  const ref = refOf(row);
  const [copied, setCopied] = useState<"Copied" | "Copy failed" | null>(null);
  let value: ReactNode = null;
  if (v.type === "value") {
    value = (
      <>
        <span data-testid="env-value" className="mono min-w-0 whitespace-pre-wrap break-all text-fg">
          {v.value}
        </span>
        {v.truncated && (
          <span data-testid="env-truncated-badge" className={CHIP_WARN}>
            <Icon name="warning" className="shrink-0" />
            truncated
          </span>
        )}
        <button
          type="button"
          data-testid="env-copy"
          aria-label={`Copy ${row.name}`}
          onClick={() =>
            copy(v.value).then(
              () => setCopied("Copied"),
              () => setCopied("Copy failed"),
            )
          }
          className={BTN_CLASS}
        >
          Copy
        </button>
        {copied !== null && (
          <span role="status" className="text-muted">
            {copied}
          </span>
        )}
      </>
    );
  } else if (v.type === "redacted") {
    value = (
      <span data-testid="env-redacted" className="text-muted">
        Hidden — sensitive name
      </span>
    );
  } else if (v.type === "masked") {
    if (v.binary || ref === null) {
      value = (
        <span data-testid="env-status" className="text-muted">
          binary, {v.byteLen} bytes
        </span>
      );
    } else {
      value = (
        <SecretVarValue
          clusterId={clusterId}
          namespace={namespace}
          object={ref.object}
          keyName={ref.key}
          byteLen={v.byteLen}
          revealSecret={revealSecret}
          copy={copy}
          maskSignal={maskSignal}
          idPrefix={`env-${container}-${row.name}`}
        />
      );
    }
  } else if (v.type === "missing") {
    const optional = ref?.optional === true;
    value = (
      <>
        <span data-testid="env-status" className="text-muted">
          Not set
        </span>
        <span data-testid="env-chip-missing" className={CHIP_WARN}>
          <Icon name="warning" className="shrink-0" />
          {optional ? "Key missing" : "Key missing — container cannot start"}
        </span>
      </>
    );
  } else if (v.type === "forbidden") {
    value = (
      <>
        <span data-testid="env-status" className="text-muted">
          Unknown
        </span>
        <span data-testid="env-chip-forbidden" className={CHIP_ERR}>
          <Icon name="warning" className="shrink-0" />
          No permission
        </span>
      </>
    );
  } else {
    value = (
      <span data-testid="env-chip-unresolved" className="text-muted">
        Not resolved here
      </span>
    );
  }
  return (
    <div data-testid={`pod-envvar-${container}-${row.name}`} className="py-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mono font-medium text-fg">{displayText(row.name)}</span>
        {value}
      </div>
      <SourceLine row={row} namespace={namespace} onShowResource={onShowResource} />
    </div>
  );
}

export default function InspectorEnvironment({
  clusterId,
  namespace,
  pod,
  loadEnvironment,
  revealSecret,
  copy = copyText,
  onShowResource,
  refreshToken,
  stale,
}: InspectorEnvironmentProps) {
  const [env, setEnv] = useState<PodEnvironment | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const runRef = useRef(0);
  const loadRef = useRef(loadEnvironment);
  loadRef.current = loadEnvironment;

  const fetchTick = tick + (refreshToken ?? 0);
  const podKey = JSON.stringify([clusterId, namespace, pod]);
  useEffect(() => {
    const run = ++runRef.current;
    setError(null);
    loadRef.current(clusterId, namespace, pod).then(
      (r) => {
        if (runRef.current === run) setEnv(r);
      },
      (err: unknown) => {
        if (runRef.current === run) setError(err);
      },
    );
    return () => {
      runRef.current += 1;
    };
  }, [fetchTick, podKey, clusterId, namespace, pod]);
  // A different pod drops the previous payload at once.
  useEffect(() => {
    setEnv(null);
  }, [podKey]);

  const maskSignal = `${refreshToken ?? 0}|${stale === true ? 1 : 0}|${tick}`;

  if (error !== null) {
    const pe = panelErrorText(error, "Pod");
    return (
      <div data-testid="pod-env-error" role="alert" className="rounded border border-err/40 bg-err/10 px-3 py-2">
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          {pe.text}
        </p>
        {!pe.fatal && (
          <div className="mt-2 flex justify-end">
            <button type="button" data-testid="pod-env-retry" onClick={() => setTick((t) => t + 1)} className={BTN_CLASS}>
              Retry
            </button>
          </div>
        )}
      </div>
    );
  }
  if (env === null) {
    return (
      <div data-testid="pod-env-loading" aria-busy="true" className="flex flex-col gap-2 py-2">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
        ))}
      </div>
    );
  }

  const empty = env.containers.every((c) => c.vars.length === 0 && c.envFromIssues.length === 0) && env.mounts.length === 0;
  return (
    <div data-testid="pod-env" className={`flex flex-col gap-2 ${stale === true ? "opacity-60" : ""}`}>
      <p className="text-muted">
        Values come from the pod spec, ConfigMaps and the downward API. Secret values are hidden: reveal one at a time
        (30 s, audit log); Copy works after Reveal.
      </p>
      {env.truncated && (
        <p data-testid="pod-env-truncated" role="status" className="text-warn">
          Some variables were not resolved — limits reached.
        </p>
      )}
      {empty && (
        <p data-testid="pod-env-empty" className="text-muted">
          This pod defines no environment variables.
        </p>
      )}
      {env.containers.map((c) => (
        <div key={`${c.kind}-${c.container}`} data-testid={`pod-env-group-${c.container}`}>
          <div className="flex items-center justify-between gap-2 border-b border-border pb-0.5">
            <span className="font-medium text-fg">
              {displayText(c.container)}
              {containerKindLabel(c)}
            </span>
            <span className="text-muted">
              {c.vars.length} {c.vars.length === 1 ? "variable" : "variables"}
            </span>
          </div>
          {c.envFromIssues.map((i) => (
            <p
              key={`${i.kind}-${i.object}`}
              data-testid={`pod-envfrom-issue-${c.container}-${i.object}`}
              className="flex flex-wrap items-center gap-2 py-1 text-muted"
            >
              <span>
                envFrom {kindLabel(i.kind)}{" "}
                <OpenLink kind={i.kind} object={i.object} namespace={namespace} onShowResource={onShowResource} />
                {i.prefix !== "" && <> · prefix <span className="mono">{displayText(i.prefix)}</span></>}
              </span>
              <span className={i.reason === "forbidden" ? CHIP_ERR : CHIP_WARN}>
                <Icon name="warning" className="shrink-0" />
                {i.reason === "forbidden"
                  ? "No permission — names and values unknown"
                  : i.optional
                    ? "Not found (optional)"
                    : "Not found — container cannot start"}
              </span>
            </p>
          ))}
          {c.vars.map((row) => (
            <VarRow
              key={row.name}
              container={c.container}
              row={row}
              clusterId={clusterId}
              namespace={namespace}
              revealSecret={revealSecret}
              copy={copy}
              onShowResource={onShowResource}
              maskSignal={maskSignal}
            />
          ))}
        </div>
      ))}
      {env.mounts.length > 0 && (
        <div data-testid="pod-env-mounts">
          <p className="border-b border-border pb-0.5 font-medium text-fg">Mounted as files</p>
          {env.mounts.map((m, i) => (
            <p
              key={`${m.container}-${m.mountPath}-${m.subPath ?? ""}-${i}`}
              data-testid={`pod-mount-${m.container}-${m.mountPath}`}
              className="flex flex-wrap items-center gap-x-2 py-1 text-muted"
            >
              <span className="mono text-fg">
                {displayText(m.mountPath)}
                {m.subPath !== null ? `/${displayText(m.subPath)}` : ""}
              </span>
              <span>
                {kindLabel(m.kind)}{" "}
                <OpenLink kind={m.kind} object={m.object} namespace={namespace} onShowResource={onShowResource} />
              </span>
              <span>container {displayText(m.container)}</span>
              {m.readOnly && <span>read-only</span>}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
