/**
 * CS-55 (slice 55-1, part B) — the four status quick-filter chips of the Pods filter bar.
 * Frozen props: openspec/changes/cs-55-pod-status-sort/design.md §2.5. Tests: `PodsStatusChips.test.tsx`.
 *
 * STUB (red): renders nothing until slice 55-1 fills it.
 */
import type { StatusChip } from "../lib/filter/statusChips";

export type PodsStatusChipsProps = {
  active: readonly StatusChip[];
  counts: Readonly<Record<StatusChip, number>>;
  onToggle: (chip: StatusChip) => void;
};

export default function PodsStatusChips(_props: PodsStatusChipsProps) {
  return null;
}
