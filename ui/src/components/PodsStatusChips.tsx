/**
 * CS-55 (slice 55-1, part B) — the four status quick-filter chips of the Pods filter bar.
 * Frozen props: openspec/changes/cs-55-pod-status-sort/design.md §2.5. Tests: `PodsStatusChips.test.tsx`.
 * Presentational only: no state, no effect, no I/O.
 */
import Icon from "./icons/Icon";
import { STATUS_CHIPS, STATUS_CHIP_LABEL, type StatusChip } from "../lib/filter/statusChips";

export type PodsStatusChipsProps = {
  active: readonly StatusChip[];
  counts: Readonly<Record<StatusChip, number>>;
  onToggle: (chip: StatusChip) => void;
};

const BASE =
  "inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const ON = "border-2 border-accent bg-accent/20 font-semibold text-fg";
const OFF = "border-border2 bg-transparent text-muted hover:bg-panel hover:text-fg";

export default function PodsStatusChips({ active, counts, onToggle }: PodsStatusChipsProps) {
  return (
    <div role="group" aria-label="Filter by status" data-testid="pods-status-chips" className="mt-1 flex flex-wrap items-center gap-1">
      {STATUS_CHIPS.map((chip) => {
        const pressed = active.includes(chip);
        return (
          <button
            key={chip}
            type="button"
            data-testid={`pods-status-chip-${chip}`}
            aria-pressed={pressed}
            onClick={() => onToggle(chip)}
            className={`${BASE} ${pressed ? ON : OFF}`}
          >
            {pressed && <Icon name="check" />}
            <span>{STATUS_CHIP_LABEL[chip]}</span>
            <span data-testid={`pods-status-chip-count-${chip}`} className="tabular-nums opacity-70">
              {counts[chip]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
