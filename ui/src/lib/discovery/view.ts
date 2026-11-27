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
import type { IpcError, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../api";
import { parseDuration } from "../filter/columns";
import type { ColumnTerm, FilterAst, FilterTerm, SortSpec } from "../filter/parse";
import { compileSafeRegex } from "../filter/regex";
import { refusalText } from "../safeCluster/refusalCopy";
import type { Activity } from "../shell/activity";
import { isBuiltInGroup, parseGvrKey } from "./kinds";
import { appendTablePage, shouldAutoLoad, startTable, type TableState } from "./table";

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
// Implementation (CS-13a-2 [green]) — contract in the module header above.
// ---------------------------------------------------------------------------

export function resourceTargetOf(
  activity: Pick<Activity, "kind" | "clusterId" | "namespace" | "target">,
): ResourceTarget | null {
  if (activity.kind !== "resources" || activity.clusterId === "") return null;
  const gvr = parseGvrKey(activity.target);
  if (gvr === null) return null;
  return {
    clusterId: activity.clusterId,
    gvrKey: activity.target,
    group: gvr.group,
    version: gvr.version,
    resource: gvr.resource,
    namespace: activity.namespace,
  };
}

/** Key of one field-selector requirement: text before the first `!=`/`==`/`=`. */
function fieldSelectorKey(requirement: string): string {
  let cut = -1;
  for (const op of ["!=", "==", "="]) {
    const idx = requirement.indexOf(op);
    if (idx >= 0 && (cut < 0 || idx < cut)) cut = idx;
  }
  return (cut < 0 ? requirement : requirement.slice(0, cut)).trim();
}

export function planResourceFilter(ast: FilterAst, target: ResourceTarget): ResourceFilterPlan {
  // 1. sort — only the three metadata paths (checked first).
  const sort = ast.sort ?? null;
  if (sort !== null && !(RESOURCE_SORT_PATHS as readonly string[]).includes(sort.path)) {
    return {
      ok: false,
      message: `--sort-by=${sort.path} is not supported for ${target.resource} — use ${RESOURCE_SORT_PATHS[0]}, ${RESOURCE_SORT_PATHS[1]} or ${RESOURCE_SORT_PATHS[2]}`,
    };
  }
  // 2. column comparisons — only `age` supports > < >= <= on a generic table.
  for (const term of ast.terms) {
    if (
      term.kind === "column" &&
      term.column !== "age" &&
      (term.op === ">" || term.op === "<" || term.op === ">=" || term.op === "<=")
    ) {
      return {
        ok: false,
        message: `${term.column}${term.op} is not supported for ${target.resource} — use :, = or !=`,
      };
    }
  }
  // 3. CRD / aggregated-API field selectors: metadata.name / metadata.namespace only.
  if (ast.fieldSelector !== null && !isBuiltInGroup(target.group)) {
    for (const requirement of ast.fieldSelector.split(",")) {
      const key = fieldSelectorKey(requirement);
      if (key !== "metadata.name" && key !== "metadata.namespace") {
        return {
          ok: false,
          message: `--field-selector on ${target.group} resources supports only metadata.name and metadata.namespace`,
        };
      }
    }
  }

  // Scope: the AST override, else the activity pin ("*" = all namespaces).
  let namespace: string | null;
  let allNamespaces: boolean;
  if (ast.scope !== null && ast.scope.kind === "namespace") {
    namespace = ast.scope.namespace;
    allNamespaces = false;
  } else if (ast.scope !== null) {
    namespace = null;
    allNamespaces = true;
  } else if (target.namespace === "*") {
    namespace = null;
    allNamespaces = true;
  } else {
    namespace = target.namespace;
    allNamespaces = false;
  }
  return {
    ok: true,
    namespace,
    allNamespaces,
    labelSelector: ast.labelSelector,
    fieldSelector: ast.fieldSelector,
    terms: ast.terms,
    sort,
    wide: ast.output === "wide",
  };
}

export function listArgsOf(target: ResourceTarget, plan: OkPlan, continueToken: string | null): ListTableArgs {
  return {
    clusterId: target.clusterId,
    group: target.group,
    version: target.version,
    resource: target.resource,
    namespace: plan.namespace,
    allNamespaces: plan.allNamespaces,
    labelSelector: plan.labelSelector,
    fieldSelector: plan.fieldSelector,
    limit: RESOURCE_PAGE_LIMIT,
    continueToken,
  };
}

/** UTF-16 code-unit order (never localeCompare — deterministic, like Go). */
function cmpString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `<int>/<int>` cell → the two numbers, or `null` (hand scan — no regex). */
function splitFractionCell(s: string): [number, number] | null {
  const slash = s.indexOf("/");
  if (slash <= 0 || slash !== s.lastIndexOf("/") || slash === s.length - 1) return null;
  const a = s.slice(0, slash);
  const b = s.slice(slash + 1);
  if (a.length > 9 || b.length > 9) return null;
  for (const part of [a, b]) {
    for (let i = 0; i < part.length; i += 1) {
      const c = part.charCodeAt(i);
      if (c < 48 || c > 57) return null;
    }
  }
  return [Number(a), Number(b)];
}

/** First table column (any priority) whose lowercased name is `canonical`. */
function columnIndexByName(columns: readonly TableColumn[], canonical: string): number {
  for (let i = 0; i < columns.length; i += 1) {
    if (columns[i].name.toLowerCase() === canonical) return i;
  }
  return -1;
}

/** String cell semantics shared by name/namespace/generic columns. */
function matchStringCell(cell: string, op: ":" | "=" | "!=", value: string): boolean {
  const c = cell.toLowerCase();
  const v = value.toLowerCase();
  return op === ":" ? c.includes(v) : op === "=" ? c === v : c !== v;
}

export function filterResourceRows(
  rows: TableRow[],
  columns: readonly TableColumn[],
  visible: readonly number[],
  terms: readonly FilterTerm[],
  nowMs: number,
): TableRow[] {
  if (terms.length === 0) return rows;

  // Precompute one matcher per term; a term that can never match (unsafe
  // regex, absent column) short-circuits the whole AND to [].
  const matchers: Array<(row: TableRow) => boolean> = [];
  for (const term of terms) {
    if (term.kind === "text") {
      const needle = term.value.toLowerCase();
      matchers.push((row) => {
        let hit = row.name.toLowerCase().includes(needle);
        if (!hit && row.namespace !== null) hit = row.namespace.toLowerCase().includes(needle);
        if (!hit) {
          for (const i of visible) {
            const cell = row.cells[i];
            if (cell != null && cell.toLowerCase().includes(needle)) {
              hit = true;
              break;
            }
          }
        }
        return term.negate ? !hit : hit;
      });
    } else if (term.kind === "regex") {
      const compiled = compileSafeRegex(term.source);
      if (!compiled.ok) return []; // unsafe/invalid → matches nothing, never throws
      const re = compiled.re;
      matchers.push((row) => {
        let hit = re.test(row.name);
        if (!hit && row.namespace !== null) hit = re.test(row.namespace);
        if (!hit) {
          for (const i of visible) {
            const cell = row.cells[i];
            if (cell != null && re.test(cell)) {
              hit = true;
              break;
            }
          }
        }
        return term.negate ? !hit : hit;
      });
    } else {
      const matcher = columnMatcher(term, columns, nowMs);
      if (matcher === null) return []; // absent column never matches, even negated
      matchers.push(matcher);
    }
  }
  return rows.filter((row) => matchers.every((matches) => matches(row)));
}

/** Matcher for one column term; `null` = the column is absent from the table. */
function columnMatcher(
  term: ColumnTerm,
  columns: readonly TableColumn[],
  nowMs: number,
): ((row: TableRow) => boolean) | null {
  if (term.column === "name" || term.column === "namespace") {
    const op = term.op;
    if (op !== ":" && op !== "=" && op !== "!=") return () => false; // parse errors; defence
    return (row) => {
      const cell = term.column === "name" ? row.name : (row.namespace ?? "");
      const matched = matchStringCell(cell, op, term.value);
      return term.negate ? !matched : matched;
    };
  }
  if (term.column === "age") {
    const limit = parseDuration(term.value);
    return (row) => {
      let matched = false;
      if (row.createdAt !== null && limit !== null) {
        const created = Date.parse(row.createdAt);
        if (!Number.isNaN(created)) {
          const secs = Math.floor((nowMs - created) / 1000);
          switch (term.op) {
            case ">":
              matched = secs > limit;
              break;
            case "<":
              matched = secs < limit;
              break;
            case ">=":
              matched = secs >= limit;
              break;
            case "<=":
              matched = secs <= limit;
              break;
            default:
              matched = false; // `: = !=` are parse errors; defence in depth
          }
        }
      }
      return term.negate ? !matched : matched;
    };
  }
  const idx = columnIndexByName(columns, term.column);
  if (idx < 0) return null;
  if (term.column === "ready" && term.value === "n/n") {
    return (row) => {
      const cell = row.cells[idx] ?? "";
      const parts = splitFractionCell(cell);
      let matched = false;
      if (parts !== null) {
        const equal = parts[0] === parts[1];
        matched = term.op === "!=" ? !equal : equal;
      }
      return term.negate ? !matched : matched;
    };
  }
  const op = term.op;
  if (op !== ":" && op !== "=" && op !== "!=") return () => false; // parse errors; defence
  return (row) => {
    const matched = matchStringCell(row.cells[idx] ?? "", op, term.value);
    return term.negate ? !matched : matched;
  };
}

export function missingFilterColumns(terms: readonly FilterTerm[], columns: readonly TableColumn[]): string[] {
  const missing: string[] = [];
  for (const term of terms) {
    if (term.kind !== "column") continue;
    if (term.column === "name" || term.column === "namespace" || term.column === "age") continue;
    if (columnIndexByName(columns, term.column) < 0 && !missing.includes(term.column)) {
      missing.push(term.column);
    }
  }
  return missing;
}

export function sortResourceRows(rows: TableRow[], sort: SortSpec | null): TableRow[] {
  if (sort === null) return rows;
  const copy = [...rows];
  switch (sort.path) {
    case ".metadata.name":
      copy.sort((a, b) => cmpString(a.name, b.name));
      break;
    case ".metadata.namespace":
      copy.sort((a, b) => {
        const ns = cmpString(a.namespace ?? "", b.namespace ?? "");
        return ns !== 0 ? ns : cmpString(a.name, b.name);
      });
      break;
    case ".metadata.creationTimestamp":
      copy.sort((a, b) => {
        const at = a.createdAt === null ? NaN : Date.parse(a.createdAt);
        const bt = b.createdAt === null ? NaN : Date.parse(b.createdAt);
        const aBad = Number.isNaN(at);
        const bBad = Number.isNaN(bt);
        if (aBad && bBad) return 0;
        if (aBad) return 1; // null/unparseable last
        if (bBad) return -1;
        return at - bt; // oldest first
      });
      break;
    default:
      break; // unreachable via planResourceFilter; keep store order
  }
  return copy;
}

export function initialLoad(): ResourceLoad {
  return { gen: 0, phase: "loading", table: null, error: null, pending: null, fetchedAtMs: null };
}

export function loadReducer(state: ResourceLoad, event: LoadEvent): ResourceLoad {
  switch (event.type) {
    case "start":
      return {
        ...state,
        gen: state.gen + 1,
        phase: "loading",
        pending: "first",
        error: null,
        table: event.keep ? state.table : null,
      };
    case "page": {
      if (event.gen !== state.gen || state.pending === null) return state;
      if (state.pending === "first") {
        return {
          ...state,
          phase: "ready",
          table: startTable(event.page),
          pending: null,
          fetchedAtMs: event.atMs,
        };
      }
      if (state.table === null) return state; // defence: pending "next" implies a table
      return { ...state, table: appendTablePage(state.table, event.page), pending: null };
    }
    case "failed": {
      if (event.gen !== state.gen || state.pending === null) return state;
      if (state.pending === "first") {
        return { ...state, phase: "error", table: null, error: event.error, pending: null };
      }
      return { ...state, phase: "ready", error: event.error, pending: null };
    }
    case "next": {
      if (state.phase !== "ready" || state.pending !== null || state.error !== null) return state;
      const table = state.table;
      if (table === null || table.continueToken === null || table.truncated) return state;
      return { ...state, pending: "next" };
    }
  }
}

export function wantsAutoPage(state: ResourceLoad): boolean {
  return (
    state.phase === "ready" &&
    state.pending === null &&
    state.error === null &&
    state.table !== null &&
    shouldAutoLoad(state.table)
  );
}

export function loadMoreGate(state: ResourceLoad): LoadMoreGate | null {
  const table = state.table;
  if (
    state.phase !== "ready" ||
    state.pending !== null ||
    state.error !== null ||
    table === null ||
    table.continueToken === null ||
    table.truncated ||
    shouldAutoLoad(table)
  ) {
    return null;
  }
  return { loaded: table.rows.length, remaining: table.remainingItemCount };
}

/** Recognise an IpcError by its `kind` tag only — never reads `Error.message`. */
function asIpcError(err: unknown): IpcError | null {
  if (typeof err !== "object" || err === null) return null;
  switch ((err as { kind?: unknown }).kind) {
    case "auth":
    case "config":
    case "k8s":
    case "notFound":
    case "invalid":
    case "cancelled":
    case "safeCluster":
      return err as IpcError;
    default:
      return null;
  }
}

export function describeResourceError(err: unknown, target: ResourceTarget): ResourceErrorView {
  const ipc = asIpcError(err);
  if (ipc === null) {
    return { kind: "other", title: `Cannot list ${target.resource}`, lines: ["request failed"], action: "retry" };
  }
  switch (ipc.kind) {
    case "k8s": {
      if (ipc.reason === "resource type not found") {
        return {
          kind: "gvrNotFound",
          title: `Resource type ${target.gvrKey} not found`,
          lines: [ipc.hint],
          action: "refreshDiscovery",
        };
      }
      if (ipc.code === 403) {
        return {
          kind: "forbidden",
          title: `Forbidden — cannot list ${target.resource}`,
          lines: [`Kubernetes API error 403 · ${ipc.reason}`, ipc.hint],
          action: "retry",
        };
      }
      if (ipc.code === 410) {
        return {
          kind: "expired",
          title: "The list changed while loading more rows",
          lines: [ipc.hint],
          action: "reload",
        };
      }
      if (ipc.code === 400 || ipc.reason === "BadRequest") {
        return {
          kind: "selector",
          title: "The server rejected the filter",
          lines: [`${ipc.reason} — ${ipc.hint}`],
          action: null,
        };
      }
      return {
        kind: "other",
        title: `Cannot list ${target.resource}`,
        lines: [`Kubernetes API error ${ipc.code} · ${ipc.reason}`, ipc.hint],
        action: "retry",
      };
    }
    case "notFound":
      return { kind: "notConnected", title: "Cluster not connected", lines: [ipc.message], action: null };
    case "auth":
      return {
        kind: "other",
        title: "Authentication failed",
        lines: [ipc.message, "Refresh your kubeconfig credentials (token/exec plugin), then try again."],
        action: "retry",
      };
    case "safeCluster":
      return {
        kind: "other",
        title: `Cannot list ${target.resource}`,
        lines: [refusalText(ipc.contextName, ipc.reason)],
        action: null,
      };
    case "invalid":
    case "config":
    case "cancelled":
      return { kind: "other", title: `Cannot list ${target.resource}`, lines: [ipc.message], action: null };
  }
}

export function emptyText(target: ResourceTarget, table: Pick<TableState, "namespaced" | "namespace">): string {
  if (!table.namespaced) return `No ${target.resource}`;
  return table.namespace !== null
    ? `No ${target.resource} in namespace ${table.namespace}`
    : `No ${target.resource} in any namespace`;
}

export function scopeLabel(table: Pick<TableState, "namespaced" | "namespace">): string {
  if (!table.namespaced) return "cluster-scoped";
  return table.namespace !== null ? `namespace: ${table.namespace}` : "all namespaces";
}

export function freshnessText(fetchedAtMs: number | null, nowMs: number): string {
  if (fetchedAtMs === null) return "";
  const s = Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000));
  if (s < 60) return `updated ${s}s ago`;
  if (s < 3600) return `updated ${Math.floor(s / 60)}m ago`;
  return `updated ${Math.floor(s / 3600)}h ago`;
}

export function loadMoreText(gate: LoadMoreGate): string {
  return gate.remaining !== null
    ? `Showing ${gate.loaded} rows — about ${gate.remaining} more`
    : `Showing ${gate.loaded} rows — more available`;
}
