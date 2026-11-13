/**
 * Generic resource view model (CS-13a-2 — pure, no I/O, no React).
 * openspec/changes/cs-13a-2-generic-table/design.md §view.ts (frozen; tests
 * `view.test.ts`). Consumer: `components/ResourceTable.tsx`.
 *
 * Builds on CS-13a-1 (`table.ts`: startTable/appendTablePage/shouldAutoLoad/
 * visibleColumns/showNamespaceColumn/rowKey/cellText; `kinds.ts`:
 * parseGvrKey/isBuiltInGroup) and the CS-06/06b filter grammar
 * (`filter/parse.ts` — the SAME `/` grammar as pods; only the mapping of the
 * AST onto a server-side Table differs, below). Inputs are never mutated.
 *
 * ## Target
 * `resourceTargetOf(activity)`: `kind !== "resources"`, empty `clusterId`, or
 * `parseGvrKey(target) === null` → `null` (the view shows "invalid resource
 * type" and makes 0 requests). Else `{ clusterId, gvrKey: target, group,
 * version, resource, namespace: activity.namespace }` (`"*"` = all ns).
 *
 * ## Filter plan — `planResourceFilter(ast, target)`
 * Checks run in this order; the first failure wins (`ok: false`, nothing is
 * requested, the previously applied filter stays):
 * 1. `sort`: absent → `null`; path ∈ {`.metadata.name`,
 *    `.metadata.namespace`, `.metadata.creationTimestamp`} → kept as is;
 *    any other path → `--sort-by=<path> is not supported for <resource> —
 *    use .metadata.name, .metadata.namespace or .metadata.creationTimestamp`.
 * 2. column terms with `>` `<` `>=` `<=` on any column other than `age` →
 *    `<column><op> is not supported for <resource> — use :, = or !=`
 *    (`<column>` = canonical name, `<op>` = the operator).
 * 3. `fieldSelector` on a NON built-in group (`!isBuiltInGroup(group)` —
 *    CRDs / aggregated APIs): every comma-separated requirement's key (text
 *    before the first `!=`, `==` or `=`, trimmed) must be `metadata.name` or
 *    `metadata.namespace`; else `--field-selector on <group> resources
 *    supports only metadata.name and metadata.namespace`. Built-in groups:
 *    passed through (the API server validates — a 400 comes back as a
 *    `selector` error).
 * Result `ok: true`:
 * - scope: `ast.scope` `{namespace}` → `namespace`, `allNamespaces: false`;
 *   `{all}` → `null`, `true`; `null` → the target's pin (`"*"` → `null`,
 *   `true`; else the pinned ns, `false`). Cluster-scoped kinds are sent the
 *   same values — Rust ignores the namespace for them (kubectl parity).
 * - `labelSelector` / `fieldSelector` = the AST's (`null` when absent).
 * - `terms` = `ast.terms` (same order); `sort` per 1; `wide` =
 *   `ast.output === "wide"`. `ast.ignored` is ignored.
 *
 * `listArgsOf(target, plan, continueToken)` = the exact `ListTableArgs`:
 * `{ clusterId, group, version, resource, namespace, allNamespaces,
 * labelSelector, fieldSelector, limit: RESOURCE_PAGE_LIMIT, continueToken }`.
 *
 * ## Local filter — `filterResourceRows(rows, columns, visible, terms, nowMs)`
 * Terms are AND-ed; `terms` empty → returns `rows` itself (same reference).
 * - text: case-insensitive substring of ANY of: `row.name`, `row.namespace`
 *   (when non-null), the non-null cells at the `visible` indexes. `negate`
 *   inverts.
 * - regex: `compileSafeRegex(source)` (case-insensitive), tested against the
 *   same strings; an unsafe/invalid regex → `[]` (never throws).
 * - column (`ColumnTerm`): the comparison below, then `negate` inverts —
 *   EXCEPT a column absent from the table, which never matches (even
 *   negated) and is reported by `missingFilterColumns`.
 *   - `name` → `row.name`; `namespace` → `row.namespace ?? ""`.
 *   - `age` → age in whole seconds = `floor((nowMs − Date.parse(createdAt))
 *     / 1000)`, compared with `parseDuration(value)` using the term's
 *     operator (`> < >= <=` only; `: = !=` cannot reach here — parse error).
 *     `createdAt` null / unparseable → no match (before `!`).
 *   - any other column (`status`, `ready`, `restarts`, `node`, `ip`) → the
 *     FIRST table column (any priority, visible or not) whose
 *     `name.toLowerCase()` equals the canonical column name; its cell
 *     (`null` → `""`) is compared as a string: `:` case-insensitive
 *     substring, `=` case-insensitive equality, `!=` its negation.
 *     Special case `ready` with value `n/n`: the cell must be `<int>/<int>`
 *     with equal parts (`=`/`:` match, `!=` inverts; a cell that is not a
 *     fraction never matches before `!`).
 * `missingFilterColumns(terms, columns)`: canonical names of column terms
 * other than `name`/`namespace`/`age` with no table column of that name
 * (case-insensitive) — input order, de-duplicated.
 *
 * `sortResourceRows(rows, sort)`: `null` → `rows` itself. Stable, ascending,
 * code-unit `<` comparison (never `localeCompare`): `.metadata.name` → by
 * name; `.metadata.namespace` → by `namespace ?? ""`, then name;
 * `.metadata.creationTimestamp` → oldest first by `Date.parse(createdAt)`,
 * null/unparseable last. Returns a new array.
 *
 * ## Load state machine — `loadReducer(state, event)`
 * One request at most in flight (`pending`). Every (re)start bumps `gen`;
 * responses carry the `gen` they were requested under and are dropped when
 * it differs or nothing is pending (late pages after Refresh / a filter
 * change never reach the table). Unchanged state → the SAME object.
 * - `initialLoad()` = `{ gen: 0, phase: "loading", table: null, error: null,
 *   pending: null, fetchedAtMs: null }`.
 * - `start {keep}` → `gen + 1`, `phase: "loading"`, `pending: "first"`,
 *   `error: null`, `table` kept when `keep` (Refresh keeps rows on screen)
 *   else `null`; `fetchedAtMs` unchanged.
 * - `page {gen, page, atMs}`: pending `first` → `table = startTable(page)`,
 *   `phase: "ready"`, `fetchedAtMs = atMs`; pending `next` →
 *   `table = appendTablePage(table, page)`. Both → `pending: null`.
 * - `failed {gen, error}`: pending `first` → `phase: "error"`, `table:
 *   null`, `error`; pending `next` → rows kept, `phase: "ready"`, `error`.
 *   Both → `pending: null`.
 * - `next`: only when `phase === "ready"`, nothing pending, `error === null`,
 *   and the table has a `continueToken` and is not `truncated` → `pending:
 *   "next"`; otherwise the same object. (Used by auto-paging AND by one
 *   "Load more" click = exactly ONE page.)
 * `wantsAutoPage(state)` ⇔ `phase === "ready"` ∧ nothing pending ∧ `error ===
 * null` ∧ `shouldAutoLoad(table)` (UXR-10: auto-page up to
 * LARGE_TABLE_THRESHOLD rows).
 * `loadMoreGate(state)`: `{ loaded: rows.length, remaining:
 * table.remainingItemCount }` when `phase === "ready"` ∧ nothing pending ∧
 * `error === null` ∧ `continueToken !== null` ∧ `!truncated` ∧
 * `!shouldAutoLoad(table)`; else `null`.
 *
 * ## Text
 * - `describeResourceError(err, target)` — never reads `Error.message`;
 *   IpcError strings are shown verbatim (sanitized in Rust — CS-H1):
 *   | input | kind | title | lines | action |
 *   |---|---|---|---|---|
 *   | k8s, reason `resource type not found` | `gvrNotFound` | `Resource type <gvrKey> not found` | `[hint]` | `refreshDiscovery` |
 *   | k8s 403 | `forbidden` | `Forbidden — cannot list <resource>` | `[Kubernetes API error 403 · <reason>, hint]` | `retry` |
 *   | k8s 410 | `expired` | `The list changed while loading more rows` | `[hint]` | `reload` |
 *   | k8s 400 or reason `BadRequest` | `selector` | `The server rejected the filter` | `[<reason> — <hint>]` | `null` |
 *   | other k8s | `other` | `Cannot list <resource>` | `[Kubernetes API error <code> · <reason>, hint]` | `retry` |
 *   | notFound | `notConnected` | `Cluster not connected` | `[message]` | `null` |
 *   | auth | `other` | `Authentication failed` | `[message, "Refresh your kubeconfig credentials (token/exec plugin), then try again."]` | `retry` |
 *   | invalid / config / cancelled | `other` | `Cannot list <resource>` | `[message]` | `null` |
 *   | anything else (Error, string, …) | `other` | `Cannot list <resource>` | `["request failed"]` | `retry` |
 * - `emptyText(target, table)`: namespaced + ns → `No <resource> in
 *   namespace <ns>`; namespaced + `null` → `No <resource> in any namespace`;
 *   cluster-scoped → `No <resource>`.
 * - `scopeLabel(table)`: cluster-scoped → `cluster-scoped`; namespaced +
 *   `null` → `all namespaces`; else `namespace: <ns>`.
 * - `freshnessText(fetchedAtMs, nowMs)`: `null` → `""`; s = max(0,
 *   floor((now − at) / 1000)); s < 60 → `updated <s>s ago`; < 3600 →
 *   `updated <floor(s/60)>m ago`; else `updated <floor(s/3600)>h ago`.
 * - `loadMoreText(gate)`: `remaining` non-null → `Showing <loaded> rows —
 *   about <remaining> more`; else `Showing <loaded> rows — more available`
 *   (plain digits, no locale grouping).
 */
import type { ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../api";
import type { FilterAst, FilterTerm, SortSpec } from "../filter/parse";
import type { Activity } from "../shell/activity";
import type { TableState } from "./table";

/** Rows requested per page (= Rust `MAX_PAGE_LIMIT`). */
export const RESOURCE_PAGE_LIMIT = 500;

/** Sort paths the generic table can honour (all others are a plan error). */
export const RESOURCE_SORT_PATHS = [
  ".metadata.name",
  ".metadata.namespace",
  ".metadata.creationTimestamp",
] as const;

/** The pinned scope of one `resources` activity. */
export type ResourceTarget = {
  clusterId: string;
  /** `activity.target` — `gvrKey` form (`apps/v1/deployments`, `v1/nodes`). */
  gvrKey: string;
  /** `""` = core group. */
  group: string;
  version: string;
  resource: string;
  /** Pinned namespace or `"*"` (all namespaces). */
  namespace: string;
};

export type ResourceFilterPlan =
  | {
      ok: true;
      namespace: string | null;
      allNamespaces: boolean;
      labelSelector: string | null;
      fieldSelector: string | null;
      terms: FilterTerm[];
      sort: SortSpec | null;
      wide: boolean;
    }
  | { ok: false; message: string };

export type OkPlan = Extract<ResourceFilterPlan, { ok: true }>;

export type LoadPhase = "loading" | "ready" | "error";

export type ResourceLoad = {
  gen: number;
  phase: LoadPhase;
  table: TableState | null;
  /** Last failure (first page → phase `error`; later page → rows kept). */
  error: unknown;
  pending: "first" | "next" | null;
  /** When the first page of the current table arrived (freshness). */
  fetchedAtMs: number | null;
};

export type LoadEvent =
  | { type: "start"; keep: boolean }
  | { type: "page"; gen: number; page: ResourceTablePage; atMs: number }
  | { type: "failed"; gen: number; error: unknown }
  | { type: "next" };

export type LoadMoreGate = { loaded: number; remaining: number | null };

export type ResourceErrorKind = "gvrNotFound" | "forbidden" | "expired" | "selector" | "notConnected" | "other";

export type ResourceErrorView = {
  kind: ResourceErrorKind;
  title: string;
  lines: string[];
  action: "refreshDiscovery" | "retry" | "reload" | null;
};

// ---------------------------------------------------------------------------
// Stubs (CS-13a-2 [red]) — the implementer replaces every body below.
// Signatures, types and constants above are frozen.
// ---------------------------------------------------------------------------

export function resourceTargetOf(
  activity: Pick<Activity, "kind" | "clusterId" | "namespace" | "target">,
): ResourceTarget | null {
  void activity;
  return null;
}

export function planResourceFilter(ast: FilterAst, target: ResourceTarget): ResourceFilterPlan {
  void ast;
  void target;
  return { ok: false, message: "not implemented" };
}

export function listArgsOf(target: ResourceTarget, plan: OkPlan, continueToken: string | null): ListTableArgs {
  void plan;
  void continueToken;
  return {
    clusterId: target.clusterId,
    group: "",
    version: "",
    resource: "",
    namespace: null,
    allNamespaces: false,
    labelSelector: null,
    fieldSelector: null,
    limit: null,
    continueToken: null,
  };
}

export function filterResourceRows(
  rows: TableRow[],
  columns: readonly TableColumn[],
  visible: readonly number[],
  terms: readonly FilterTerm[],
  nowMs: number,
): TableRow[] {
  void columns;
  void visible;
  void terms;
  void nowMs;
  return rows;
}

export function missingFilterColumns(terms: readonly FilterTerm[], columns: readonly TableColumn[]): string[] {
  void terms;
  void columns;
  return [];
}

export function sortResourceRows(rows: TableRow[], sort: SortSpec | null): TableRow[] {
  void sort;
  return rows;
}

export function initialLoad(): ResourceLoad {
  return { gen: 0, phase: "loading", table: null, error: null, pending: null, fetchedAtMs: null };
}

export function loadReducer(state: ResourceLoad, event: LoadEvent): ResourceLoad {
  void event;
  return state;
}

export function wantsAutoPage(state: ResourceLoad): boolean {
  void state;
  return false;
}

export function loadMoreGate(state: ResourceLoad): LoadMoreGate | null {
  void state;
  return null;
}

export function describeResourceError(err: unknown, target: ResourceTarget): ResourceErrorView {
  void err;
  void target;
  return { kind: "other", title: "", lines: [], action: null };
}

export function emptyText(target: ResourceTarget, table: Pick<TableState, "namespaced" | "namespace">): string {
  void target;
  void table;
  return "";
}

export function scopeLabel(table: Pick<TableState, "namespaced" | "namespace">): string {
  void table;
  return "";
}

export function freshnessText(fetchedAtMs: number | null, nowMs: number): string {
  void fetchedAtMs;
  void nowMs;
  return "";
}

export function loadMoreText(gate: LoadMoreGate): string {
  void gate;
  return "";
}
