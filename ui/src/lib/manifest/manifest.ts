/**
 * Manifest (YAML view/edit) IPC adapter + pure helpers (CS-09-2, Zone C). The
 * only module that calls the `resource_manifest_*` commands. Frozen contract:
 * openspec/changes/cs-09-yaml-apply/design.md §4.1 (pinned by
 * `manifest.test.ts`).
 *
 * Rules (implementer):
 *   - `viewManifest` sends exactly `(clusterId, target)`; `dryRunManifest`
 *     exactly `{ clusterId, target, text, force }`; `applyManifest` exactly
 *     `{ clusterId, ticketId }` — never a context, kubeconfig or a `force`
 *     flag at apply time (the ticket carries it);
 *   - typed `IpcError`s are rethrown verbatim (as `api.ts` `unwrap`);
 *   - `isMockMode()` ⇒ `viewManifest` resolves a fixture built from
 *     `MOCK_PODS` (unknown pod ⇒ the same 404 `IpcError` as `describePod`);
 *     `dryRunManifest` / `applyManifest` reject with
 *     `{ kind: "invalid", message: MANIFEST_NEEDS_DESKTOP }`, no IPC;
 *   - never log manifest text.
 *
 * Stub (`[red]`).
 */
import type {
  ApplyOutcome_Serialize,
  DryRunOutcome_Serialize,
  FieldConflict_Serialize,
  InvalidCause_Serialize,
  ManifestView,
} from "../bindings";

export type { ManifestView };
export type DryRunOutcome = DryRunOutcome_Serialize;
export type ApplyOutcome = ApplyOutcome_Serialize;
export type FieldConflict = FieldConflict_Serialize;
export type InvalidCause = InvalidCause_Serialize;

/** One object by GVR (`group: ""` = core; `namespace: null` = cluster-scoped). */
export type ResourceRef = {
  group: string;
  version: string;
  resource: string;
  namespace: string | null;
  name: string;
};

export type DryRunArgs = { clusterId: string; target: ResourceRef; text: string; force: boolean };
export type ApplyArgs = { clusterId: string; ticketId: string };

/** Mock mode ⇒ dry-run / apply reject with this message (no IPC). */
export const MANIFEST_NEEDS_DESKTOP = "Editing YAML needs the k8x desktop app.";

/** Same cap as the backend (`MAX_MANIFEST_TEXT_BYTES`), counted in UTF-8 bytes. */
export const MAX_MANIFEST_TEXT_BYTES = 1024 * 1024;

/** `lineDiff` gives up (truncated, no lines) above this many input lines. */
export const MAX_DIFF_LINES = 20000;

export type DiffLine = { op: "same" | "add" | "del"; text: string };

/** Core `v1` pod reference. */
export function podManifestRef(namespace: string, name: string): ResourceRef {
  void namespace;
  void name;
  return { group: "", version: "", resource: "", namespace: null, name: "" };
}

export async function viewManifest(clusterId: string, target: ResourceRef): Promise<ManifestView> {
  void clusterId;
  void target;
  throw new Error("not implemented (CS-09-2)");
}

export async function dryRunManifest(args: DryRunArgs): Promise<DryRunOutcome> {
  void args;
  throw new Error("not implemented (CS-09-2)");
}

export async function applyManifest(args: ApplyArgs): Promise<ApplyOutcome> {
  void args;
  throw new Error("not implemented (CS-09-2)");
}

/** UTF-8 byte length of `text`. */
export function textBytes(text: string): number {
  void text;
  return -1;
}

/**
 * Line diff `before` → `after` (LCS; for a replaced block every `del` precedes
 * its `add`s). Lines are split on `"\n"`; a trailing `"\n"` adds no empty line;
 * `""` has no lines. More than `MAX_DIFF_LINES` input lines in total ⇒
 * `{ lines: [], truncated: true }`.
 */
export function lineDiff(before: string, after: string): { lines: DiffLine[]; truncated: boolean } {
  void before;
  void after;
  return { lines: [], truncated: true };
}

/** `".data.mode — managed by helm"` / `"… — managed by another field manager"`. */
export function conflictText(c: FieldConflict): string {
  void c;
  return "";
}

/** `"data.mode: FieldValueInvalid"` / `"FieldValueRequired"` (no field). */
export function invalidText(c: InvalidCause): string {
  void c;
  return "";
}
