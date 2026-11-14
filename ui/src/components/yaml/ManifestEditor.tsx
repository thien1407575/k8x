/**
 * YAML activity body: view → edit → server dry-run → diff → confirm → SSA
 * apply (CS-09-2, Zone C). Frozen contract:
 * openspec/changes/cs-09-yaml-apply/design.md §4.3 (pinned by
 * `ManifestEditor.test.tsx`); layout/copy beyond the pinned ids and strings
 * come from the approved `ui-ux.md` (design gate, DECISIONS #28).
 *
 * Editor = plain `<textarea>` (Monaco is design Q2 — not installed). Diff =
 * `lineDiff` (pure TS). Nothing is written to the cluster before the user
 * confirms Apply; overriding field owners needs its own confirm AND a new
 * forced dry-run + diff + Apply confirm (two explicit confirms).
 *
 * Stub (`[red]`): renders the root only.
 */
import {
  applyManifest,
  dryRunManifest,
  viewManifest,
  type ApplyArgs,
  type ApplyOutcome,
  type DryRunArgs,
  type DryRunOutcome,
  type ManifestView,
  type ResourceRef,
} from "../../lib/manifest/manifest";

export type LoadManifest = (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
export type DryRunManifest = (args: DryRunArgs) => Promise<DryRunOutcome>;
export type ApplyManifest = (args: ApplyArgs) => Promise<ApplyOutcome>;

export type ManifestEditorProps = {
  clusterId: string;
  target: ResourceRef;
  /** Absent ⇒ `viewManifest`. */
  loadManifest?: LoadManifest;
  /** Absent ⇒ `dryRunManifest`. */
  dryRun?: DryRunManifest;
  /** Absent ⇒ `applyManifest`. */
  apply?: ApplyManifest;
};

export function ManifestEditor({
  clusterId,
  target,
  loadManifest = viewManifest,
  dryRun = dryRunManifest,
  apply = applyManifest,
}: ManifestEditorProps) {
  void clusterId;
  void target;
  void loadManifest;
  void dryRun;
  void apply;
  return <section data-testid="manifest-editor" aria-label="YAML" />;
}
