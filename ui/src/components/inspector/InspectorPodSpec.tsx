/**
 * InspectorPodSpec (CS-08b-2) — the "Pod spec" section of the pod Inspector:
 * volumes, per-container mounts + probes, tolerations, nodeSelector and an
 * affinity summary (kubectl describe "Volumes", "Mounts", "Liveness/
 * Readiness/Startup", "Tolerations", "Node-Selectors").
 *
 * Contract (openspec/changes/cs-08b-2-pod-spec/design.md §InspectorPodSpec —
 * frozen testids/copy, tests `InspectorView.podSpec.test.tsx`,
 * `InspectorPodSpec.loading.test.tsx`):
 * - rendered by `InspectorView` inside the describe content (mounts only once
 *   the first describe snapshot is shown — no call while the describe is
 *   pending/failed or for an unsupported target);
 * - root `<section data-testid="inspector-podspec" aria-label="Pod spec">`
 *   with ONE heading `Pod spec`;
 * - loading lifecycle = `InspectorEvents` exactly (mount → ONE
 *   `loadPodSpec(clusterId, namespace, pod)`; `reloadToken` change → reload;
 *   superseded/unmounted results dropped; in-flight cap: Refresh while
 *   pending → ONE coalesced follow-up; StrictMode-safe cleanup reset);
 * - `inspector-podspec-loading` ("Loading pod spec…") only while the FIRST
 *   load is pending; on reload the previous content stays visible;
 * - error → `inspector-podspec-error` (role alert; `errorText` of
 *   InspectorView) + `inspector-podspec-retry` ("Retry") → reloads the pod
 *   spec only; never hides the describe content;
 * - `hasPodSpecDetails(data) === false` → `inspector-podspec-empty`:
 *   "No volumes, probes or scheduling constraints."
 * - volumes `<ul data-testid="inspector-volumes">` (only when non-empty), one
 *   `<li data-testid="inspector-volume-<index>">` per volume in wire order:
 *   `⟨name⟩: <volumeSourceText>`; a hostPath volume (`isHostPathVolume`)
 *   also shows `⚠` (aria-hidden) + warn tone — never colour alone (D3);
 * - per container that has mounts or a probe (wire order):
 *   `<div data-testid="inspector-podspec-container-<name>">` with the name
 *   (+ ` (init)` / ` (ephemeral)`), mounts
 *   `<ul data-testid="inspector-mounts-<name>">` (`<li>` = `mountText`,
 *   only when non-empty), and one line per present probe
 *   `inspector-probe-<name>-liveness|readiness|startup` =
 *   `Liveness: ` / `Readiness: ` / `Startup: ` + `probeText`;
 * - `<ul data-testid="inspector-tolerations">` (`tolerationText`) and
 *   `<ul data-testid="inspector-node-selector">` (`nodeSelectorText`), each
 *   only when non-empty; `inspector-affinity` = `Affinity: ` +
 *   `affinityText` only when `affinity !== null`;
 * - `inspector-podspec-truncated` only when `truncated`:
 *   "Pod spec truncated — some entries were cut to fit the inspector bounds."
 * - text nodes only (no raw HTML).
 */
import type { PodSpecDescribe } from "../../lib/api";

export type LoadPodSpec = (clusterId: string, namespace: string, pod: string) => Promise<PodSpecDescribe>;

export type InspectorPodSpecProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  loadPodSpec: LoadPodSpec;
  /** Bumped by InspectorView Refresh → reload (0 on mount). */
  reloadToken: number;
};

// CS-08b-2 [red] stub — implementer writes the component (contract above).
export default function InspectorPodSpec(props: InspectorPodSpecProps) {
  void props;
  return null;
}
