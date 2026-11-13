/**
 * `--sort-by` (CS-06b-1, UXR-29 #1) — pure, no I/O.
 *
 * kubectl takes a JSONPath; k8x does NOT evaluate JSONPath. Only the paths in
 * {@link SORT_PATHS} are accepted, each mapped to one visible `PodRow` column
 * (openspec/changes/cs-06b-1-filter-kubectl/design.md §Sort — frozen):
 *
 * - Normalisation before lookup: trim; strip ONE surrounding `{…}`; prepend
 *   `.` when missing (`metadata.name`, `{.metadata.name}` → `.metadata.name`).
 *   Raw length > {@link MAX_SORT_PATH_LENGTH} → error.
 * - Unknown path → error listing the supported paths.
 * - Order: ascending like kubectl (no descending in CS-06b-1).
 *   - strings (`name`, `namespace`, `node`, `ip`): UTF-16 code-unit order
 *     (`a < b`, NOT localeCompare — deterministic, same as Go string sort);
 *   - `restarts`: numeric;
 *   - `age` (`.metadata.creationTimestamp`): oldest first = larger `ageSecs`
 *     first;
 *   - `null` cells (node/ip/age) always last;
 *   - ties broken by (namespace, name) code-unit order — stable and total.
 * - `.status.containerStatuses[0].restartCount` maps to the `restarts`
 *   column, which is the SUM over containers (approximation: equal for
 *   single-container pods — design.md §Open questions).
 *
 * CS-06b-2b (openspec/changes/cs-06b-2b-columns-views/design.md §Sort —
 * frozen; tests `sort.desc.test.ts`):
 * - Descending = ONE leading `-` before the path (`-.metadata.name`,
 *   `-{.metadata.name}`, `-metadata.name`) — a k8x-only spelling (kubectl
 *   has no descending sort; Copy as kubectl refuses it). The `-` is stripped
 *   after the trim and BEFORE the CS-06b-1 normalisation; `--x`, `-` and
 *   `-{}` are errors (same message). The length cap applies to the raw value.
 *   Result: `{ path, column, desc: true }`; ascending specs carry NO `desc`
 *   key (absent, never `false`) — every CS-06b-1 AST keeps its shape.
 * - `sortRows` with `desc`: the PRIMARY key is reversed (`age` desc = newest
 *   first); `null` cells stay LAST and ties stay (namespace, name) ASCENDING.
 * - Header sort (`nextHeaderSort`): a click cycles none → asc → desc → none
 *   on the same column; a click on another column starts ascending on it.
 *   Only {@link SORTABLE_COLUMNS} get a header control (Status/Ready/labels/
 *   usage have no `--sort-by` path).
 */
import type { PodRow } from "../api";
import type { ColumnName } from "./columns";

export const SORT_PATHS = {
  ".metadata.name": "name",
  ".metadata.namespace": "namespace",
  ".metadata.creationTimestamp": "age",
  ".status.containerStatuses[0].restartCount": "restarts",
  ".spec.nodeName": "node",
  ".status.podIP": "ip",
} as const satisfies Readonly<Record<string, ColumnName>>;

export type SortPath = keyof typeof SORT_PATHS;

export type SortSpec = {
  /** Canonical JSONPath (a key of {@link SORT_PATHS}) — what Copy-as-kubectl emits. */
  path: SortPath;
  column: ColumnName;
  /** CS-06b-2b: descending (`--sort-by=-<path>`); ABSENT when ascending. */
  desc?: true;
};

/** CS-06b-2b: the columns a header click can sort — one per {@link SORT_PATHS} entry. */
export const SORTABLE_COLUMNS = ["name", "namespace", "restarts", "node", "ip", "age"] as const;
export type SortableColumn = (typeof SORTABLE_COLUMNS)[number];

/** CS-06b-2b: column → canonical path (reverse of {@link SORT_PATHS}; total by construction). */
const COLUMN_PATHS = Object.fromEntries(
  Object.entries(SORT_PATHS).map(([path, column]) => [column, path]),
) as Record<SortableColumn, SortPath>;

/** CS-06b-2b: the canonical `--sort-by` path of a sortable column (reverse of {@link SORT_PATHS}). */
export function sortPathOf(column: SortableColumn): SortPath {
  return COLUMN_PATHS[column];
}

/**
 * CS-06b-2b header click: `current` ascending on `column` → the same column
 * descending; descending on `column` → `undefined` (no sort); anything else
 * (no sort, another column) → `column` ascending (no `desc` key). Pure.
 */
export function nextHeaderSort(current: SortSpec | undefined, column: SortableColumn): SortSpec | undefined {
  const path = sortPathOf(column);
  if (current === undefined || current.column !== column) return { path, column };
  if (current.desc === true) return undefined;
  return { path, column, desc: true };
}

export const MAX_SORT_PATH_LENGTH = 256;

export type SortParse = { ok: true; sort: SortSpec } | { ok: false; message: string };

/** The supported-path list for error messages (never echoes the raw value). */
const SUPPORTED_PATHS = Object.keys(SORT_PATHS).join(", ");

/** Normalise + whitelist a `--sort-by` value. */
export function parseSortPath(raw: string): SortParse {
  const unsupported = {
    ok: false as const,
    message: `unsupported sort path — supported: ${SUPPORTED_PATHS}`,
  };
  if (raw.length > MAX_SORT_PATH_LENGTH) return unsupported;
  let path = raw.trim();
  // CS-06b-2b: ONE leading `-` = descending (k8x-only). Stripped after the
  // trim, BEFORE normalisation; NO re-trim afterwards (design-review ruling 1:
  // `- .metadata.name` stays unsupported). `-`, `--x`, `-{}` fall through to
  // the same unsupported message.
  let desc = false;
  if (path.startsWith("-")) {
    desc = true;
    path = path.slice(1);
  }
  // Strip ONE surrounding `{…}` (kubectl's relaxed spelling).
  if (path.startsWith("{") && path.endsWith("}")) path = path.slice(1, -1);
  if (!path.startsWith(".")) path = `.${path}`;
  if (!Object.prototype.hasOwnProperty.call(SORT_PATHS, path)) return unsupported;
  const canonical = path as SortPath;
  const sort: SortSpec = { path: canonical, column: SORT_PATHS[canonical] };
  if (desc) sort.desc = true;
  return { ok: true, sort };
}

/** UTF-16 code-unit order (NOT localeCompare — deterministic, like Go). */
function cmpString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorted COPY of `rows` (never mutates); `sort` null/undefined → a copy in input order. */
export function sortRows(rows: readonly PodRow[], sort: SortSpec | null | undefined): PodRow[] {
  const copy = [...rows];
  if (sort == null) return copy;
  const column = sort.column;
  const desc = sort.desc === true;
  copy.sort((a, b) => {
    let d = 0;
    switch (column) {
      case "name":
        d = cmpString(a.name, b.name);
        break;
      case "namespace":
        d = cmpString(a.namespace, b.namespace);
        break;
      case "restarts":
        d = a.restarts - b.restarts;
        break;
      case "age":
        // Oldest first = larger ageSecs first; null/absent age LAST in both
        // directions (CS-06b-2b: desc reverses the primary key only).
        if (a.ageSecs == null || b.ageSecs == null) {
          if (a.ageSecs != null) return -1;
          if (b.ageSecs != null) return 1;
          break; // both null → tie-break below
        }
        d = b.ageSecs - a.ageSecs;
        break;
      case "node":
      case "ip": {
        const av = a[column];
        const bv = b[column];
        if (av == null || bv == null) {
          if (av != null) return -1;
          if (bv != null) return 1;
          break; // both null → tie-break below
        }
        d = cmpString(av, bv);
        break;
      }
    }
    if (d !== 0) return desc ? -d : d;
    // Ties: (namespace, name) ASCENDING — stable and total, also when desc.
    const ns = cmpString(a.namespace, b.namespace);
    return ns !== 0 ? ns : cmpString(a.name, b.name);
  });
  return copy;
}
