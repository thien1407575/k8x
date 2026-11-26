/**
 * CS-55 (slice 55-1) — pods Status header sort comparator. Frozen signature:
 * openspec/changes/cs-55-pod-status-sort/design.md §2.1. Tests: `podStatusSort.test.ts`.
 */
import type { PodRow } from "../api";
import { TONE_RANK, toneOfStatus } from "./statusTone";

export type PodStatusSortDir = "asc" | "desc";
/** Minimal row shape (structural; `PodRow` satisfies it). */
export type PodStatusKey = Pick<PodRow, "status" | "name"> & { namespace?: string | null };

function cmpText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Comparator for `Array#sort`: tone rank, then status text (both negated for "desc"),
 * then namespace asc, then name asc (same in both directions).
 */
export function comparePodStatus(a: PodStatusKey, b: PodStatusKey, dir: PodStatusSortDir): number {
  const sign = dir === "desc" ? -1 : 1;
  const sa = a.status ?? "";
  const sb = b.status ?? "";
  const text = cmpText(sa, sb);
  // Same case-folded status text = same group (returns 0 only for equal text, ns and name).
  if (text !== 0) {
    const rank = TONE_RANK[toneOfStatus(sa)] - TONE_RANK[toneOfStatus(sb)];
    return sign * (rank !== 0 ? rank : text);
  }
  const ns = cmpText(a.namespace ?? "", b.namespace ?? "");
  if (ns !== 0) return ns;
  return cmpText(a.name ?? "", b.name ?? "");
}
