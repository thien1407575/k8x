/**
 * Inspector pod-spec helpers (CS-08b-2 — frozen in
 * openspec/changes/cs-08b-2-pod-spec/design.md §TypeScript; test
 * `podSpec.test.ts`). Pure module: no React, no IPC.
 *
 * Every string of a `PodSpecDescribe` is untrusted cluster data. Rust already
 * sanitizes (control/bidi/zero-width → U+FFFD, capped) and never carries
 * secret material (names/types only); the UI sanitizes AGAIN through
 * `displayText` (CS-08a) and renders text nodes only. Below, `⟨x⟩` means
 * `displayText(x)` (`—` when null/empty); numbers are printed as-is.
 *
 * - `volumeSourceText(src)`:
 *   secret → `secret ⟨secretName⟩` (+ ` (optional)` when optional);
 *   configMap → `configmap ⟨name⟩` (+ ` (optional)`);
 *   projected → `projected: ` + `projectedSourceText` of each source joined
 *   by `", "` (no sources → `projected`);
 *   persistentVolumeClaim → `pvc ⟨claimName⟩` (+ ` (read-only)`);
 *   emptyDir → `emptyDir` (+ ` medium=⟨medium⟩` when set) (+ ` limit=⟨sizeLimit⟩` when set);
 *   hostPath → `hostPath ⟨path⟩` (+ ` (⟨hostPathType⟩)` when set);
 *   downwardApi → `downward API`;
 *   csi → `csi ⟨driver⟩` (+ ` (read-only)`) (+ ` secret ⟨nodePublishSecretName⟩` when set);
 *   ephemeral → `ephemeral` (+ ` storageClass=⟨storageClass⟩` when set);
 *   nfs → `nfs ⟨server⟩:⟨path⟩` (+ ` (read-only)`);
 *   other → `⟨kind⟩`; unknown → `unknown source`.
 * - `projectedSourceText(p)`: serviceAccountToken → `service account token`
 *   (+ ` (expires <n>s)` when `expirationSeconds !== null`); secret →
 *   `secret ⟨name⟩` (+ ` (optional)`); configMap → `configmap ⟨name⟩`
 *   (+ ` (optional)`); downwardApi → `downward API`; other → `⟨kind⟩`;
 *   unknown → `unknown`.
 * - `isHostPathVolume(v)`: `v.source.type === "hostPath"` (UI flags it:
 *   icon + text, never colour alone — D3).
 * - `mountText(m)`: `⟨mountPath⟩ from ⟨name⟩ (ro|rw)`; with a non-empty
 *   `subPath`: `⟨mountPath⟩ from ⟨name⟩ (ro|rw, subPath ⟨subPath⟩)`.
 * - `probeHandlerText(h)` (kubectl describe vocabulary):
 *   exec → `exec` / `exec (⟨command⟩)`;
 *   httpGet → `http-get <scheme lower-cased>://<host>:<port><path>` where
 *   `<host>` = `""` when null (else ⟨host⟩), then ` (headers: ⟨a⟩, ⟨b⟩)`
 *   when `headers` is non-empty (NAMES only — values never exist here);
 *   tcpSocket → `tcp-socket <host>:⟨port⟩` (`<host>` as above);
 *   grpc → `grpc :<port>` (+ ` service=⟨service⟩` when set);
 *   unknown → `unknown handler`.
 * - `probeText(p)`: `probeHandlerText(p.handler)` +
 *   ` delay=<initialDelaySecs>s timeout=<timeoutSecs>s period=<periodSecs>s #success=<successThreshold> #failure=<failureThreshold>`.
 * - `tolerationText(t)` (kubectl): `⟨key⟩` (empty when null) +
 *   `=⟨value⟩` when value set + `:⟨effect⟩` when effect set; then
 *   ` op=Exists` when `operator === "Exists"`; then ` for <n>s` when
 *   `tolerationSeconds !== null`; trimmed; empty → `—`.
 * - `nodeSelectorText(kv)`: `⟨key⟩=⟨value⟩`.
 * - `affinityText(a)`: `null` → `—`; else the parts whose required+preferred
 *   > 0, in order `node affinity`, `pod affinity`, `pod anti-affinity`, each
 *   `<label>: <r> required, <p> preferred`, joined by ` · `.
 * - `hasPodSpecDetails(spec)`: false iff no volumes, no tolerations, no
 *   nodeSelector entries, `affinity === null` and every container has no
 *   mounts and no probe.
 */
import type {
  AffinitySummary,
  KeyValue,
  PodSpecDescribe,
  ProbeHandler,
  ProbeInfo,
  ProjectedSourceInfo,
  TolerationInfo,
  VolumeInfo,
  VolumeMountInfo,
  VolumeSourceInfo,
} from "../api";
import { displayText } from "./inspect";

/** `⟨x⟩` of the header contract: `displayText`, `—` when null/empty. */
const optSuffix = (value: string | null | undefined, suffix: string): string =>
  value ? `${suffix}${displayText(value)}` : "";

export function volumeSourceText(src: VolumeSourceInfo): string {
  switch (src.type) {
    case "secret":
      return `secret ${displayText(src.secretName)}${src.optional ? " (optional)" : ""}`;
    case "configMap":
      return `configmap ${displayText(src.name)}${src.optional ? " (optional)" : ""}`;
    case "projected":
      return src.sources.length === 0
        ? "projected"
        : `projected: ${src.sources.map(projectedSourceText).join(", ")}`;
    case "persistentVolumeClaim":
      return `pvc ${displayText(src.claimName)}${src.readOnly ? " (read-only)" : ""}`;
    case "emptyDir":
      return `emptyDir${optSuffix(src.medium, " medium=")}${optSuffix(src.sizeLimit, " limit=")}`;
    case "hostPath":
      return `hostPath ${displayText(src.path)}${src.hostPathType ? ` (${displayText(src.hostPathType)})` : ""}`;
    case "downwardApi":
      return "downward API";
    case "csi":
      return `csi ${displayText(src.driver)}${src.readOnly ? " (read-only)" : ""}${optSuffix(src.nodePublishSecretName, " secret ")}`;
    case "ephemeral":
      return `ephemeral${optSuffix(src.storageClass, " storageClass=")}`;
    case "nfs":
      return `nfs ${displayText(src.server)}:${displayText(src.path)}${src.readOnly ? " (read-only)" : ""}`;
    case "other":
      return displayText(src.kind);
    case "unknown":
      return "unknown source";
  }
}

export function projectedSourceText(p: ProjectedSourceInfo): string {
  switch (p.type) {
    case "serviceAccountToken":
      return p.expirationSeconds != null
        ? `service account token (expires ${p.expirationSeconds}s)`
        : "service account token";
    case "secret":
      return `secret ${displayText(p.name)}${p.optional ? " (optional)" : ""}`;
    case "configMap":
      return `configmap ${displayText(p.name)}${p.optional ? " (optional)" : ""}`;
    case "downwardApi":
      return "downward API";
    case "other":
      return displayText(p.kind);
    case "unknown":
      return "unknown";
  }
}

export function isHostPathVolume(v: VolumeInfo): boolean {
  return v.source.type === "hostPath";
}

export function mountText(m: VolumeMountInfo): string {
  const sub = m.subPath ? `, subPath ${displayText(m.subPath)}` : "";
  return `${displayText(m.mountPath)} from ${displayText(m.name)} (${m.readOnly ? "ro" : "rw"}${sub})`;
}

export function probeHandlerText(h: ProbeHandler): string {
  switch (h.type) {
    case "exec":
      return h.command ? `exec (${displayText(h.command)})` : "exec";
    case "httpGet": {
      const host = h.host ? displayText(h.host) : "";
      const headers = h.headers.length > 0 ? ` (headers: ${h.headers.map(displayText).join(", ")})` : "";
      return `http-get ${displayText(h.scheme).toLowerCase()}://${host}:${displayText(h.port)}${displayText(h.path)}${headers}`;
    }
    case "tcpSocket": {
      const host = h.host ? displayText(h.host) : "";
      return `tcp-socket ${host}:${displayText(h.port)}`;
    }
    case "grpc":
      return `grpc :${h.port}${optSuffix(h.service, " service=")}`;
    case "unknown":
      return "unknown handler";
  }
}

export function probeText(p: ProbeInfo): string {
  return (
    `${probeHandlerText(p.handler)} delay=${p.initialDelaySecs}s timeout=${p.timeoutSecs}s` +
    ` period=${p.periodSecs}s #success=${p.successThreshold} #failure=${p.failureThreshold}`
  );
}

export function tolerationText(t: TolerationInfo): string {
  const text =
    (t.key ? displayText(t.key) : "") +
    optSuffix(t.value, "=") +
    optSuffix(t.effect, ":") +
    (t.operator === "Exists" ? " op=Exists" : "") +
    (t.tolerationSeconds != null ? ` for ${t.tolerationSeconds}s` : "");
  const trimmed = text.trim();
  return trimmed === "" ? "—" : trimmed;
}

export function nodeSelectorText(kv: KeyValue): string {
  return `${displayText(kv.key)}=${displayText(kv.value)}`;
}

export function affinityText(a: AffinitySummary | null): string {
  if (a === null) return "—";
  const parts: string[] = [];
  if (a.nodeRequiredTerms + a.nodePreferredTerms > 0) {
    parts.push(`node affinity: ${a.nodeRequiredTerms} required, ${a.nodePreferredTerms} preferred`);
  }
  if (a.podAffinityRequired + a.podAffinityPreferred > 0) {
    parts.push(`pod affinity: ${a.podAffinityRequired} required, ${a.podAffinityPreferred} preferred`);
  }
  if (a.podAntiAffinityRequired + a.podAntiAffinityPreferred > 0) {
    parts.push(`pod anti-affinity: ${a.podAntiAffinityRequired} required, ${a.podAntiAffinityPreferred} preferred`);
  }
  return parts.join(" · ");
}

export function hasPodSpecDetails(spec: PodSpecDescribe): boolean {
  if (spec.volumes.length > 0 || spec.tolerations.length > 0 || spec.nodeSelector.length > 0) return true;
  if (spec.affinity != null) return true;
  return spec.containers.some(
    (c) => c.mounts.length > 0 || c.liveness != null || c.readiness != null || c.startup != null,
  );
}
