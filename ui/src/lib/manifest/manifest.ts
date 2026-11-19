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
 */
import { isMockMode } from "../api";
import {
  commands,
  type ApplyOutcome_Serialize,
  type DryRunOutcome_Serialize,
  type FieldConflict_Serialize,
  type InvalidCause_Serialize,
  type IpcError,
  type ManifestView,
} from "../bindings";
import { MOCK_PODS } from "../mock-data";
import { demoManifest } from "../mock/demo";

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
  return { group: "", version: "v1", resource: "pods", namespace, name };
}

/** Unwrap the tauri-specta `typedError` result; rethrow the `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/**
 * View one object. Mock mode: core/v1 pods keep the CS-09 pretty-JSON fixture
 * built from `MOCK_PODS` (matched by name, like `describePod`; an unknown pod
 * is the same 404 `IpcError`); every other GVR resolves the CS-21-0 demo
 * manifest (`demoManifest`, YAML, Secrets masked) — a ref that is not a demo
 * row is a 404 `IpcError`. Tauri: exactly `(clusterId, target)`.
 */
export async function viewManifest(clusterId: string, target: ResourceRef): Promise<ManifestView> {
  if (isMockMode()) {
    if (target.group === "" && target.version === "v1" && target.resource === "pods") {
      const pod = MOCK_PODS.find((p) => p.name === target.name);
      if (pod === undefined) {
        // Mirrors the real command's 404 for an unknown pod (no network).
        throw {
          kind: "k8s",
          code: 404,
          reason: "NotFound",
          hint: `pod \`${target.name}\` not found in namespace \`${target.namespace ?? ""}\``,
        } satisfies IpcError;
      }
      const doc = {
        apiVersion: "v1",
        kind: "Pod",
        metadata: { name: pod.name, namespace: pod.namespace },
        spec: { nodeName: pod.node },
        status: { podIP: pod.ip },
      };
      return {
        text: JSON.stringify(doc, null, 2),
        format: "json",
        masked: false,
        editable: true,
        kind: "Pod",
        apiVersion: "v1",
      };
    }
    const demo = demoManifest(target);
    if (demo !== null) return demo;
    // Mirrors the real command's 404 for an unknown object (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `${target.resource} \`${target.name}\` not found in namespace \`${target.namespace ?? ""}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourceManifestView(clusterId, target));
}

/**
 * Server dry-run of the edited text. Mock mode rejects (editing needs the
 * desktop app); Tauri sends exactly `{ clusterId, target, text, force }` —
 * `force` lives ONLY here, never at apply time (the ticket carries it).
 */
export async function dryRunManifest(args: DryRunArgs): Promise<DryRunOutcome> {
  if (isMockMode()) throw { kind: "invalid", message: MANIFEST_NEEDS_DESKTOP } satisfies IpcError;
  return unwrap(
    commands.resourceManifestDryRun({
      clusterId: args.clusterId,
      target: args.target,
      text: args.text,
      force: args.force,
    }),
  );
}

/** Apply exactly what the dry-run ticket holds. Mock mode rejects; no IPC. */
export async function applyManifest(args: ApplyArgs): Promise<ApplyOutcome> {
  if (isMockMode()) throw { kind: "invalid", message: MANIFEST_NEEDS_DESKTOP } satisfies IpcError;
  return unwrap(commands.resourceManifestApply({ clusterId: args.clusterId, ticketId: args.ticketId }));
}

/** UTF-8 byte length of `text`. */
export function textBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Split on `"\n"`; ONE trailing newline adds no empty line; `""` = no lines. */
function splitLines(text: string): string[] {
  if (text === "") return [];
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  return body.split("\n");
}

/**
 * LCS diff of the middle (prefix-trimmed) region. Deletions are grouped
 * BEFORE the additions of the same replaced block. The DP table is
 * Uint16 (LCS length ≤ 20000 fits); a pathological middle beyond the cell
 * budget degrades to a whole-block del/add (still del-before-add, still
 * correct — just coarser), never an unbounded allocation.
 */
function lcsDiff(a: readonly string[], b: readonly string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ op: "add", text }));
  if (m === 0) return a.map((text) => ({ op: "del", text }));
  if (n * m > 4_000_000) {
    return [...a.map((text) => ({ op: "del" as const, text })), ...b.map((text) => ({ op: "add" as const, text }))];
  }
  const width = m + 1;
  const dp = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        a[i] === b[j]
          ? (dp[(i + 1) * width + (j + 1)] ?? 0) + 1
          : Math.max(dp[(i + 1) * width + j] ?? 0, dp[i * width + (j + 1)] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let pendingDel: string[] = [];
  let pendingAdd: string[] = [];
  const flush = (): void => {
    for (const text of pendingDel) out.push({ op: "del", text });
    for (const text of pendingAdd) out.push({ op: "add", text });
    pendingDel = [];
    pendingAdd = [];
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      flush();
      out.push({ op: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * width + j] ?? 0) >= (dp[i * width + (j + 1)] ?? 0)) {
      pendingDel.push(a[i]);
      i += 1;
    } else {
      pendingAdd.push(b[j]);
      j += 1;
    }
  }
  while (i < n) {
    pendingDel.push(a[i]);
    i += 1;
  }
  while (j < m) {
    pendingAdd.push(b[j]);
    j += 1;
  }
  flush();
  return out;
}

/**
 * Line diff `before` → `after` (LCS; for a replaced block every `del` precedes
 * its `add`s). Lines are split on `"\n"`; a trailing `"\n"` adds no empty line;
 * `""` has no lines. More than `MAX_DIFF_LINES` input lines in total ⇒
 * `{ lines: [], truncated: true }`.
 */
export function lineDiff(before: string, after: string): { lines: DiffLine[]; truncated: boolean } {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length + b.length > MAX_DIFF_LINES) return { lines: [], truncated: true };
  // Common prefix only — a suffix trim would regroup a trailing addition
  // ahead of the last common line (the LCS walk must place it after).
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i += 1) lines.push({ op: "same", text: a[i] });
  lines.push(...lcsDiff(a.slice(start), b.slice(start)));
  return { lines, truncated: false };
}

/** `".data.mode — managed by helm"` / `"… — managed by another field manager"`. */
export function conflictText(c: FieldConflict): string {
  return c.manager === null ? `${c.field} — managed by another field manager` : `${c.field} — managed by ${c.manager}`;
}

/** `"data.mode: FieldValueInvalid"` / `"FieldValueRequired"` (no field). */
export function invalidText(c: InvalidCause): string {
  return c.field === null ? c.reason : `${c.field}: ${c.reason}`;
}
