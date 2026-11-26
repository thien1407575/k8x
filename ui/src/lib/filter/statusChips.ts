/**
 * CS-55 (slice 55-1, part B) — pods status quick-filter chips: pure helpers. Frozen
 * signatures: openspec/changes/cs-55-pod-status-sort/design.md §2.4. Tests: `statusChips.test.ts`.
 *
 * STUB (red): matches nothing / changes nothing until slice 55-1 fills it. Reuse
 * `toneOfStatus` from `../table/statusTone` for the failing group — never copy its table.
 */
export const STATUS_CHIPS = ["running", "pending", "failing", "completed"] as const;
export type StatusChip = (typeof STATUS_CHIPS)[number];

/** Visible label per chip (text, not an icon: these are filter tokens, DECISIONS #57). */
export const STATUS_CHIP_LABEL: Readonly<Record<StatusChip, string>> = {
  running: "Running",
  pending: "Pending",
  failing: "Failing",
  completed: "Completed",
};

/** The one chip a status word belongs to, or `null` (Terminating, Unknown, unlisted words, empty). */
export function statusChipOf(_status: string | null | undefined): StatusChip | null {
  return null;
}

/** Rows whose status is in ANY active chip (OR). Empty `active` returns `rows` itself (same reference). */
export function applyStatusChips<T extends { status: string }>(rows: readonly T[], _active: readonly StatusChip[]): readonly T[] {
  return rows;
}

/** Rows per chip over `rows` (zeros included). */
export function countStatusChips(_rows: readonly { status: string }[]): Readonly<Record<StatusChip, number>> {
  return { running: 0, pending: 0, failing: 0, completed: 0 };
}

/** Add or remove `chip`; the result is in `STATUS_CHIPS` order with no duplicates; input not mutated. */
export function toggleStatusChip(active: readonly StatusChip[], _chip: StatusChip): StatusChip[] {
  return [...active];
}
