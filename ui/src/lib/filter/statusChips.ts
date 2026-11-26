/**
 * CS-55 (slice 55-1, part B) — pods status quick-filter chips: pure helpers. Frozen
 * signatures: openspec/changes/cs-55-pod-status-sort/design.md §2.4. Tests: `statusChips.test.ts`.
 */
import { toneOfStatus } from "../table/statusTone";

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
export function statusChipOf(status: string | null | undefined): StatusChip | null {
  if (status === null || status === undefined) return null;
  const s = status.trim();
  if (s === "") return null;
  if (toneOfStatus(s) === "err" || s.includes("Error")) return "failing";
  switch (s) {
    case "Pending":
    case "ContainerCreating":
    case "PodInitializing":
      return "pending";
    case "Running":
      return "running";
    case "Succeeded":
    case "Completed":
    case "Complete":
      return "completed";
    default:
      return s.startsWith("Init:") ? "pending" : null;
  }
}

/** Rows whose status is in ANY active chip (OR). Empty `active` returns `rows` itself (same reference). */
export function applyStatusChips<T extends { status: string }>(rows: readonly T[], active: readonly StatusChip[]): readonly T[] {
  if (active.length === 0) return rows;
  return rows.filter((r) => {
    const chip = statusChipOf(r.status);
    return chip !== null && active.includes(chip);
  });
}

/** Rows per chip over `rows` (zeros included). */
export function countStatusChips(rows: readonly { status: string }[]): Readonly<Record<StatusChip, number>> {
  const counts: Record<StatusChip, number> = { running: 0, pending: 0, failing: 0, completed: 0 };
  for (const r of rows) {
    const chip = statusChipOf(r.status);
    if (chip !== null) counts[chip] += 1;
  }
  return counts;
}

/** Add or remove `chip`; the result is in `STATUS_CHIPS` order with no duplicates; input not mutated. */
export function toggleStatusChip(active: readonly StatusChip[], chip: StatusChip): StatusChip[] {
  const next = new Set<StatusChip>(active);
  if (next.has(chip)) next.delete(chip);
  else next.add(chip);
  return STATUS_CHIPS.filter((c) => next.has(c));
}
