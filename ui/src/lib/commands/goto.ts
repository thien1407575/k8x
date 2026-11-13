/**
 * Go-to object — grammar, object index and request scheduling (CS-16b,
 * ui-shell §5.1 UXR-26/27, UXR-10). Pure: no React, no IPC.
 * Frozen contract: openspec/changes/cs-16b-resource-goto/design.md.
 *
 * ## Grammar — `parseGoto(text, mode)`
 * `mode = "plain"`: the palette text without prefix (Ctrl+P). `mode =
 * "jump"`: the text AFTER the leading `:` (called by `parseJump` only when
 * the jump is not `:ctx` / `:ns` and not a bare kind token).
 *  1. `text.trim() === ""` → `null`.
 *  2. `text.length > MAX_GOTO_LEN` → error `query too long`; any C0/C1
 *     control character → error `invalid character`.
 *  3. Tokens = split on whitespace. Flags (anywhere):
 *     `-A` | `--all-namespaces` → namespace `"*"`;
 *     `-n <ns>` | `--namespace <ns>` | `-n=<ns>` | `--namespace=<ns>` →
 *     namespace `<ns>` (missing value → error `expected a namespace after
 *     -n`; not a DNS-1123 label ≤ 63 → error `not a valid namespace name`);
 *     a second namespace flag of any kind → error `conflicting namespace
 *     flags`; any other token starting with `-` (length > 1) → error
 *     `unknown flag`. Everything else is a positional.
 *  4. Positionals:
 *     - 0 → `{kindToken: null, name: "", exact: false, bare: false}`.
 *     - 1 without `/`: plain → `{kindToken: null, name: p, bare: <no
 *       flags>}`; jump → `{kindToken: lower(p), name: ""}`.
 *     - 1 with `/`: an empty segment → error PATH; `isGvrLike(p)` → plain
 *       without flags: `null` (a resource TYPE — CS-16a kinds search);
 *       otherwise error `expected [kind] name`. 2 segments → `{kindToken:
 *       lower(seg0), name: seg1, exact: true}` (kubectl `kind/name`,
 *       `deployment.apps/api`); 3 segments → error PATH; ≥ 4 segments →
 *       parsed from the RIGHT (context names may contain `/`, e.g. EKS
 *       ARNs): `name` = last, `kindToken` = lower(2nd last), namespace =
 *       3rd last (DNS-1123 label, else error `not a valid namespace name`;
 *       together with a namespace flag → error `conflicting namespace
 *       flags`), `context` = the remaining leading segments joined by `/`,
 *       `exact: true`.
 *     - 2 → neither may contain `/` (else error `expected [kind] name`):
 *       `{kindToken: lower(p0), name: p1}`.
 *     - ≥ 3 → error `expected [kind] name`.
 *     PATH = `expected kind/name or context/namespace/kind/name`.
 *  5. `name` keeps its case; `context` keeps its case. Error messages never
 *     contain the input text.
 *
 * ## Object lists
 * - `objectRequests(query, index, namespace)` — the lists the query needs
 *   (none for `exact` queries; none when `kindToken === null` and
 *   `name.length < GOTO_MIN_QUERY`; none when the effective namespace is
 *   `null`). Effective namespace = `query.namespace ?? namespace`; `"*"` ⇒
 *   `{namespace: null, allNamespaces: true}`.
 *   - `kindToken === null` → `GOTO_KINDS` in order; with `index` only those
 *     present in `index.byKey`; without `index` (discovery not loaded)
 *     only `v1/pods`.
 *   - `kindToken` ∈ `POD_ALIASES` (palette.ts: po/pod/pods) → `v1/pods`.
 *   - otherwise (needs `index`, else `[]`): `resolveResource(index,
 *     kindToken)` → first `GOTO_MAX_KIND_MATCHES` entries; a cluster-scoped
 *     entry → `{namespace: null, allNamespaces: false}`.
 *   Deduplicated by `objectListKey`, order kept.
 * - `nextObjectLoads(wanted, loads, started)` — which wanted lists to start
 *   NOW, in `wanted` order: skip keys already in `loads` (any state); skip
 *   a gvr that has a `loading` entry in `loads` (≤ 1 request in flight per
 *   kind) or was already chosen in this call; stop when
 *   `inFlight + chosen === GOTO_MAX_IN_FLIGHT` or `started + chosen ===
 *   GOTO_MAX_LISTS` (per palette opening).
 * - `objectsFromTablePage(page, expect)` — `null` when `page.clusterId !==
 *   expect.clusterId` or `page.gvr !== expect.gvr` (late / foreign page).
 *   Else entries for the first `GOTO_PAGE_LIMIT` rows: `{gvr, namespace,
 *   name, status}` (EXACTLY these 4 keys); `status` = the cell of the first
 *   column named `status`, else `phase`, else `ready` (case-insensitive;
 *   `null`/missing cell → `""`); for `SECRETS_GVR` the cells are NEVER read
 *   and `status` is `""` (UXR-21: Secret = names only). `truncated` =
 *   `continueToken !== null || truncatedRows || rows.length >
 *   GOTO_PAGE_LIMIT`.
 * - `objectsFromPods(rows, namespace)` — the pods watch cache as a list:
 *   rows of `namespace` (`null` or `"*"` = every row), first
 *   `GOTO_PAGE_LIMIT`, `status` = `row.status`, `gvr` = `v1/pods`;
 *   `truncated` when more rows matched.
 */
import type { PodRow_Serialize as PodRow } from "../bindings";
import type { ResourceTablePage } from "../api";
import type { KindIndex } from "../discovery/kinds";

export const MAX_GOTO_LEN = 256;

/** Kinds searched by a bare name (ui-shell §5.1 "common kinds"). Never Secrets. */
export const GOTO_KINDS = [
  "v1/pods",
  "apps/v1/deployments",
  "apps/v1/statefulsets",
  "apps/v1/daemonsets",
  "v1/services",
  "networking.k8s.io/v1/ingresses",
  "v1/configmaps",
  "batch/v1/jobs",
  "batch/v1/cronjobs",
] as const;

export const SECRETS_GVR = "v1/secrets";

/** Rows per list (ONE page, never follows `continue`): 9 × 200 = 1 800 ≤ UXR-10's 2 000. */
export const GOTO_PAGE_LIMIT = 200;
/** Concurrent list requests per palette opening. */
export const GOTO_MAX_IN_FLIGHT = 3;
/** Distinct lists started per palette opening (2 scopes of the 9 kinds). */
export const GOTO_MAX_LISTS = 18;
/** A bare name shorter than this searches kinds only. */
export const GOTO_MIN_QUERY = 2;
/** Object hits shown (inside the palette's 50-item cap). */
export const GOTO_MAX_OBJECT_ITEMS = 30;
/** Kind hits kept before object hits for a bare name with object search on. */
export const GOTO_KIND_HITS = 5;
/** Resolutions of an explicit kind token (ambiguous CRD kinds). */
export const GOTO_MAX_KIND_MATCHES = 3;
/** Quiet time after the wanted lists change before new requests start. */
export const GOTO_DEBOUNCE_MS = 150;

export type ObjectQuery = {
  /** Lowercased kind token (`po`, `deploy`, `deployment.apps`), `null` = common kinds. */
  kindToken: string | null;
  /** Object name (fuzzy unless `exact`); `""` = every object of the kind. */
  name: string;
  /** DNS-1123 label, `"*"` (-A), or `null` = the palette's namespace. */
  namespace: string | null;
  /** Context of a pasted `ctx/ns/kind/name`, else `null`. */
  context: string | null;
  /** Pasted `kind/name` or `ctx/ns/kind/name` → open directly, no index. */
  exact: boolean;
  /** One plain word without flags → ALSO a resource-type search (CS-16a). */
  bare: boolean;
};

export type GotoParse = { ok: true; query: ObjectQuery } | { ok: false; message: string };

export type ObjectListRequest = {
  /** `gvrKey` of the kind. */
  gvr: string;
  namespace: string | null;
  allNamespaces: boolean;
};

export type ObjectEntry = {
  gvr: string;
  /** `null` for cluster-scoped kinds. */
  namespace: string | null;
  name: string;
  /** Status / Phase / Ready cell, `""` when none (always `""` for Secrets). */
  status: string;
};

export type ObjectList = { entries: readonly ObjectEntry[]; truncated: boolean };

export type ObjectLoad =
  | { request: ObjectListRequest; state: "loading" }
  | { request: ObjectListRequest; state: "ok"; list: ObjectList }
  | { request: ObjectListRequest; state: "error"; reason: string };

/** Keyed by `objectListKey(request)`. */
export type ObjectLoads = ReadonlyMap<string, ObjectLoad>;

/**
 * A gvr key shape, not `kind/name`: 2 segments whose FIRST is a Kubernetes
 * version (`^v[0-9]+((alpha|beta)[0-9]+)?$` — `v1/pods`), or 3 segments
 * whose MIDDLE is one (`apps/v1/deployments`). Anything else → false.
 */
export function isGvrLike(token: string): boolean {
  void token;
  return false;
}

export function parseGoto(text: string, mode: "plain" | "jump"): GotoParse | null {
  void text;
  void mode;
  return null;
}

/** Collision-free key: JSON tuple `[gvr, namespace, allNamespaces]`. */
export function objectListKey(request: ObjectListRequest): string {
  return JSON.stringify([request.gvr, request.namespace, request.allNamespaces]);
}

export function objectRequests(
  query: ObjectQuery,
  index: KindIndex | null,
  namespace: string | null,
): ObjectListRequest[] {
  void query;
  void index;
  void namespace;
  return [];
}

export function nextObjectLoads(
  wanted: readonly ObjectListRequest[],
  loads: ObjectLoads,
  started: number,
): ObjectListRequest[] {
  void wanted;
  void loads;
  void started;
  return [];
}

export function objectsFromTablePage(
  page: ResourceTablePage,
  expect: { clusterId: string; gvr: string },
): ObjectList | null {
  void page;
  void expect;
  return null;
}

export function objectsFromPods(rows: readonly PodRow[], namespace: string | null): ObjectList {
  void rows;
  void namespace;
  return { entries: [], truncated: false };
}
