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
};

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
  // Strip ONE surrounding `{…}` (kubectl's relaxed spelling).
  if (path.startsWith("{") && path.endsWith("}")) path = path.slice(1, -1);
  if (!path.startsWith(".")) path = `.${path}`;
  if (!Object.prototype.hasOwnProperty.call(SORT_PATHS, path)) return unsupported;
  const canonical = path as SortPath;
  return { ok: true, sort: { path: canonical, column: SORT_PATHS[canonical] } };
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
        // Oldest first = larger ageSecs first; null age last.
        if (a.ageSecs === null && b.ageSecs === null) d = 0;
        else if (a.ageSecs === null) d = 1;
        else if (b.ageSecs === null) d = -1;
        else d = b.ageSecs - a.ageSecs;
        break;
      case "node":
      case "ip": {
        const av = a[column];
        const bv = b[column];
        if (av === null && bv === null) d = 0;
        else if (av === null) d = 1;
        else if (bv === null) d = -1;
        else d = cmpString(av, bv);
        break;
      }
    }
    // Ties: (namespace, name) — stable and total.
    if (d !== 0) return d;
    const ns = cmpString(a.namespace, b.namespace);
    return ns !== 0 ? ns : cmpString(a.name, b.name);
  });
  return copy;
}
