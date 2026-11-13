/**
 * Label display helpers for the pods table (CS-06b-2a, `-L` / `--show-labels`)
 * — pure, no I/O. Labels arrive already sanitized + capped by Rust
 * (`k8x_kube::pod_table::pod_labels`); they are still untrusted text and are
 * rendered as text nodes only (never raw HTML).
 *
 * Contract (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Label
 * columns — frozen; tests `labels.test.ts`):
 * - `labelValue(labels, key)`: `undefined` labels (not loaded yet / not
 *   requested) → {@link LABEL_MISSING}; key absent → `""` (kubectl prints an
 *   empty cell); else the value (a redacted value is shown as delivered).
 * - `labelsText(labels)`: `undefined` → {@link LABEL_MISSING}; no items →
 *   `"<none>"` (kubectl), or {@link LABEL_TRUNCATED} alone when truncated;
 *   else `key=value` joined by `,` in delivered order, plus
 *   `"," + LABEL_TRUNCATED` when `truncated`.
 * - `labelIndex(entries)`: `rowKey(entry.row)` (`namespace/name`) → labels,
 *   for entries that carry `labels` only (others are absent from the map).
 */
import type { PodLabels } from "../bindings";

/** Header text of the `--show-labels` column. */
export const LABELS_HEADER = "Labels";
/** Cell text when labels are not (yet) known for the row. */
export const LABEL_MISSING = "—";
/** Marker appended when Rust dropped labels (count/byte cap). */
export const LABEL_TRUNCATED = "…";

export function labelValue(labels: PodLabels | undefined, key: string): string {
  // STUB (CS-06b-2a [red]) — implementer: contract above.
  void labels;
  void key;
  return "";
}

export function labelsText(labels: PodLabels | undefined): string {
  // STUB (CS-06b-2a [red]) — implementer: contract above.
  void labels;
  return "";
}

export function labelIndex(
  entries: readonly { row: { namespace: string; name: string }; labels?: PodLabels }[],
): Map<string, PodLabels> {
  // STUB (CS-06b-2a [red]) — implementer: contract above.
  void entries;
  return new Map();
}
