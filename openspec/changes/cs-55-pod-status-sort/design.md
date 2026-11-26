# CS-55 — Design (frozen interface)

## 1. Facts (verified in code at base 2e1f548)

- `PodsTable.tsx:97` `HEADER_SORT_COLUMN` has no `Status`; the header renders as plain text.
- `PodsTable.tsx:810-885` renders the three header-sort kinds in one branch chain: ports (`portsColumn.sortable`), usage (`usage.sortable`), kubectl column (`onSort`).
- `App.tsx:1129-1132` holds `podsUsageSort` and `podsPortsSort`, both `{ key: dedupeKey(activity), ... }`. `handleHeaderSort` (3041), `handleUsageSort` (3064), `handlePortsSort` (3088) and `view.topPods` (4621) each clear the others. `visibleRows` (4801) picks one sort. `sort={... ? null : appliedAst.sort}` (5110) stops a column header claiming the order.
- `PodsUsageTable.tsx:48,102` forwards unknown props to `PodsTable` (`...tableProps`), so a new `PodsTable` prop needs no change there.
- `lib/table/statusTone.ts`: `toneOfStatus(word)`, `TONE_RANK` err 0, warn 1, info 2, ok 3, neutral 4.
- Copy-as-kubectl: `FilterBar.tsx:204` `toKubectl(appliedAst, target)`; `--sort-by` is emitted only from `ast.sort` (`kubectl.ts:146`).

## 2. Frozen interfaces

### 2.1 `ui/src/lib/table/podStatusSort.ts` (new)

```ts
import type { PodRow } from "../api";
export type PodStatusSortDir = "asc" | "desc";
/** Minimal row shape (structural; `PodRow` satisfies it). */
export type PodStatusKey = Pick<PodRow, "status" | "name"> & { namespace?: string | null };
/**
 * Comparator for `Array#sort`. Key, in order:
 *  1. TONE_RANK[toneOfStatus(status)]   (asc: err first)
 *  2. status text, case-folded          (asc: a..z)
 *  both of 1 and 2 are negated for "desc";
 *  3. namespace asc, 4. name asc        (the same in both directions, case-folded).
 * Returns 0 only when status text (case-folded), namespace and name are all equal.
 */
export function comparePodStatus(a: PodStatusKey, b: PodStatusKey, dir: PodStatusSortDir): number;
```

Rules: pure, no throw, no mutation; `status` null/empty is neutral with empty text (sorts as the neutral group's first by text). Cmp text = `toLowerCase()` then `<` / `>` (same as `sortCycle.cmpText`; no locale).

### 2.2 `PodsTable.tsx` (opt-in prop)

```ts
export type PodsStatusSort = { sort: "asc" | "desc" | null; onSort: () => void };
// PodsTableProps:
statusSort?: PodsStatusSort;
```

- Absent: the Status header is plain text, no `aria-sort` (today's behaviour).
- Given: header cell text stays `Status` (wrapped in `<button type="button" data-testid="pods-sort-status">`, class from `sortButtonClass(sort !== null, sort === "desc")`); `<th aria-sort>` = `none` | `ascending` | `descending` from `sort`. Click calls `onSort()` once. Hidden `status` column renders no header (existing `isVisible`).
- The table never reorders rows; the caller sorts.

### 2.3 `App.tsx`

- State `podsStatusSort: { key: string; dir: "asc" | "desc" } | null`, keyed by `dedupeKey(liveActivity)` like ports.
- `handleStatusSort`: same shape as `handlePortsSort` (cycle none, asc, desc, none; clears `podsUsageSort`, `podsPortsSort`, and the AST `sort` canonically).
- `handleHeaderSort`, `handleUsageSort`, `handlePortsSort`, `view.topPods` also `setPodsStatusSort(null)`.
- `activeStatusSort` (computed like `activePortsSort`). `visibleRows`: status branch first: `[...filteredRows].sort((a, b) => comparePodStatus(a, b, dir))`.
- `sort={... || activeStatusSort !== null ? null : ...}` so no column header claims the order.
- `<PodsUsageTable statusSort={{ sort: activeStatusSort, onSort: handleStatusSort }} />`.

### 2.4 `ui/src/lib/filter/statusChips.ts` (new, part B; stub exists, red)

```ts
export const STATUS_CHIPS = ["running", "pending", "failing", "completed"] as const; // fixed order, exactly 4
export type StatusChip = (typeof STATUS_CHIPS)[number];
export const STATUS_CHIP_LABEL: Readonly<Record<StatusChip, string>>; // Running | Pending | Failing | Completed
export function statusChipOf(status: string | null | undefined): StatusChip | null;
export function applyStatusChips<T extends { status: string }>(rows: readonly T[], active: readonly StatusChip[]): readonly T[];
export function countStatusChips(rows: readonly { status: string }[]): Readonly<Record<StatusChip, number>>;
export function toggleStatusChip(active: readonly StatusChip[], chip: StatusChip): StatusChip[];
```

**Grouping** (verified against `toneOfStatus`, `statusTone.ts`, and the status words the app really produces: `pod_row` in `k8x-kube/src/resources.rs:222-237` = `Terminating` | first container waiting reason | pod phase, or the phase `reason` for Failed/Succeeded; the fixture mode in `mock-data.ts` also has `Completed` and `BackOff`). Case-sensitive, trimmed, first match wins in this order:

| Chip | Rule | Real examples |
|---|---|---|
| `failing` | `toneOfStatus(s) === "err"`, or `s` contains `Error` | CrashLoopBackOff, BackOff, Error, ImagePullBackOff, ErrImagePull, OOMKilled, Failed, Evicted, CreateContainerError, CreateContainerConfigError, Init:Error |
| `pending` | `s` in {Pending, ContainerCreating, PodInitializing} or `s` starts with `Init:` (not err) | Pending, ContainerCreating, PodInitializing, Init:0/2 |
| `running` | `s === "Running"` | Running |
| `completed` | `s` in {Succeeded, Completed, Complete} | Succeeded (real phase), Completed (fixture/kubectl wording) |
| none | everything else | Terminating, Unknown, empty, unlisted words |

Deviations from the first proposal, on purpose:
- `Completed` is **not** in the CS-35 tone table (it is `neutral`), and a real finished pod has status `Succeeded`; so `completed` is an explicit word list, not a tone group.
- `Terminating` and `Unknown` are `warn` in the tone table but are not "Pending"; they are in no chip (OQ-6).
- `running` is the status word only, with no ready-count condition: a pod that is Running but 0/1 ready would otherwise be in no chip at all. Use `ready!=n/n` to find those (OQ-7).
- Words the tone table lacks (e.g. `InvalidImageName`) are in no chip unless they contain `Error`. `statusTone.ts` is a CS-35 file and is not touched (OQ-8).

Rules: pure, never throws, no mutation. `statusChipOf` runs after `trim()`; `null`/`undefined`/empty = none. It builds no regex from cluster text and uses only `startsWith` / `includes` / own-property or `switch` lookups, so `__proto__`, `constructor` and similar words give `null` (test pins it). `applyStatusChips(rows, [])` returns `rows` itself (no copy); otherwise it keeps the input order and the rows whose chip is in `active` (OR); rows in no chip are hidden while any chip is active. `countStatusChips` counts the rows per chip with zeros for empty chips. `toggleStatusChip` returns a new array in `STATUS_CHIPS` order, without duplicates.

### 2.5 `ui/src/components/PodsStatusChips.tsx` (new, part B; stub exists, red)

```ts
export type PodsStatusChipsProps = {
  active: readonly StatusChip[];
  counts: Readonly<Record<StatusChip, number>>;
  onToggle: (chip: StatusChip) => void;
};
export default function PodsStatusChips(props: PodsStatusChipsProps): JSX.Element;
```

- `<div role="group" aria-label="Filter by status" data-testid="pods-status-chips">` holding exactly four `<button type="button" data-testid="pods-status-chip-<key>" aria-pressed="true|false">`, in `STATUS_CHIPS` order. Each shows the text label (`STATUS_CHIP_LABEL`) and a count in `<span data-testid="pods-status-chip-count-<key>">N</span>`.
- Hit target at least 24px (`min-h-6` or taller class), a visible `focus-visible:ring` (or outline) class, pressed state visible by more than colour (filled background plus a check or a border change; the `aria-pressed` attribute is the programmatic state). Text labels are allowed because these are filter tokens, not action buttons (DECISIONS #57). Native buttons: Enter and Space work.
- Presentational only: no state, no effect, no I/O.

### 2.6 `App.tsx` (part B)

- State `podsStatusChips: { key: string; chips: StatusChip[] } | null`, keyed by `dedupeKey(liveActivity)` like the sorts. `activeStatusChips` = `chips` when the key matches the live activity, else `[]`. The state is App-owned, so it survives a reconnect (`watchEpoch`), a refresh and a typed server filter of the same activity, the same way the typed filter survives them; another activity starts with no chips.
- `handleToggleStatusChip(chip)`: `setPodsStatusChips({ key, chips: toggleStatusChip(activeStatusChips, chip) })`. No resubscribe, no `storeRoute`.
- `handleClear` (FilterBar Esc) also `setPodsStatusChips(null)`. `handleApply` leaves the chips alone (typed filter AND chips).
- Pipeline: `typedRows = applyLocalFilter(rowsWithLiveAge, appliedAst.terms)` (today's `filteredRows`); `statusChipCounts = countStatusChips(typedRows)`; `filteredRows = applyStatusChips(typedRows, activeStatusChips)`. Sorts (`visibleRows`) read `filteredRows` unchanged. The namespace scope is applied before this (server subscription or subset merge), so chips AND with it.
- Render `<PodsStatusChips active counts onToggle />` in the filter row under `<FilterBar />`, inside the same `min-w-0 flex-1` column, only when `liveActivity !== null`. `FilterBar.tsx` is not touched.
- Copy-as-kubectl: no change. It reads `appliedAst`; the chips are not in the AST, so nothing is emitted (tests pin `field-selector` / `status.phase` absence). The existing "local terms are not in the command" note is unchanged; chips add no new `kubectl` fragment.
- Route codec (`route.ts`): **not** changed in this slice (OQ-4).

## 3. Threat / safety

Status text is untrusted cluster text. It is only compared (no markup, no regex built from it, no `eval`). `toneOfStatus` uses `Object.prototype.hasOwnProperty` (own-property lookup), so a status such as `__proto__` cannot pick up an inherited tone. Test pins it. The same holds for `statusChipOf` (tested with `__proto__`, `constructor`, `toString`, `hasOwnProperty`). Chips never reach the IPC layer: no `--field-selector status.phase` and no new command.

## 4. Rebase points

`App.tsx` and `PodsTable.tsx` are hot files; keep the diff to the lines in 2.2/2.3/2.6. CS-54 and later changes that touch `visibleRows` must keep the status branch first and must keep `filteredRows` as `applyStatusChips(typedRows, ...)`.

## 5. Review

Claude (Zone C, `docs/agent/03-security.md` not triggered). No `security-reviewer`.
