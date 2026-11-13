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

// CS-08b-2 [red] stubs — implementer replaces every body (contract above).

export function volumeSourceText(src: VolumeSourceInfo): string {
  void src;
  return "";
}

export function projectedSourceText(p: ProjectedSourceInfo): string {
  void p;
  return "";
}

export function isHostPathVolume(v: VolumeInfo): boolean {
  void v;
  return false;
}

export function mountText(m: VolumeMountInfo): string {
  void m;
  return "";
}

export function probeHandlerText(h: ProbeHandler): string {
  void h;
  return "";
}

export function probeText(p: ProbeInfo): string {
  void p;
  return "";
}

export function tolerationText(t: TolerationInfo): string {
  void t;
  return "";
}

export function nodeSelectorText(kv: KeyValue): string {
  void kv;
  return "";
}

export function affinityText(a: AffinitySummary | null): string {
  void a;
  return "";
}

export function hasPodSpecDetails(spec: PodSpecDescribe): boolean {
  void spec;
  return false;
}
