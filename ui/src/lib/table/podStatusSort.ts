/**
 * CS-55 (slice 55-1) — pods Status header sort comparator. Frozen signature:
 * openspec/changes/cs-55-pod-status-sort/design.md §2.1. Tests: `podStatusSort.test.ts`.
 *
 * STUB (red): always `0` until slice 55-1 fills it. Reuse `TONE_RANK` / `toneOfStatus`
 * from `./statusTone` — never copy the rank table.
 */
import type { PodRow } from "../api";

export type PodStatusSortDir = "asc" | "desc";
/** Minimal row shape (structural; `PodRow` satisfies it). */
export type PodStatusKey = Pick<PodRow, "status" | "name"> & { namespace?: string | null };

/**
 * Comparator for `Array#sort`: tone rank, then status text (both negated for "desc"),
 * then namespace asc, then name asc (same in both directions).
 */
export function comparePodStatus(_a: PodStatusKey, _b: PodStatusKey, _dir: PodStatusSortDir): number {
  return 0;
}
