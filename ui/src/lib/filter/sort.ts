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

/** Normalise + whitelist a `--sort-by` value. */
export function parseSortPath(raw: string): SortParse {
  void raw;
  return { ok: false, message: "--sort-by is not implemented yet (CS-06b-1 stub)" };
}

/** Sorted COPY of `rows` (never mutates); `sort` null/undefined → a copy in input order. */
export function sortRows(rows: readonly PodRow[], sort: SortSpec | null | undefined): PodRow[] {
  void sort;
  return [...rows]; // CS-06b-1 STUB
}
