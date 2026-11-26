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

## 3. Threat / safety

Status text is untrusted cluster text. It is only compared (no markup, no regex built from it, no `eval`). `toneOfStatus` uses `Object.prototype.hasOwnProperty` (own-property lookup), so a status such as `__proto__` cannot pick up an inherited tone. Test pins it.

## 4. Rebase points

`App.tsx` and `PodsTable.tsx` are hot files; keep the diff to the lines in 2.2/2.3. CS-54 and later changes that touch `visibleRows` must keep the status branch first.

## 5. Review

Claude (Zone C, `docs/agent/03-security.md` not triggered). No `security-reviewer`.
