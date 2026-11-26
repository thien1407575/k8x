# CS-55 G2 whole-change review (slice 55-1, Zone C UI)

**Verdict: APPROVED**

## BLOCKING
None.

## Conformance checked
- Comparator (`podStatusSort.ts`): tone rank via imported `TONE_RANK`/`toneOfStatus`, then text, then ns/name asc in both directions; desc negates rank+text only. Matches design 2.1.
- Chips (`statusChips.ts`): OR within chips (`applyStatusChips`), AND with typed filter (`typedRows` -> `filteredRows`, counts over typed rows), empty chips returns same reference. Lookups via `switch`/`toneOfStatus`; no regex from cluster text.
- App wiring: chips are App-owned keyed state (not in AST/route), so toggling does not resubscribe and Copy-as-kubectl is unaffected. `handleClear` calls `setPodsStatusChips(null)` (Esc path; covered by test (c)). Status sort exclusive with usage/ports/kubectl sort (four clear-others lines present); `sort=` null while active.
- Scope: changed non-doc files are exactly the allowed list plus the six planner tests (and 815ba17 edits to two of them). No package.json/lockfile/bindings/Zone A change; no new deps; no console logging; no unwrap-like constructs.
- A11y: chips are `<button aria-pressed>` in `role=group`, `min-h-6` (24px), `focus-visible:ring-2`, non-colour pressed cue (check icon + bold + thicker border); Status header is a real button with `aria-sort` none/ascending/descending, shared `sortButtonClass`.

## Test integrity (815ba17, R-55-1-A)
Preserves intent. Changes are limited to the default/baseline order (arrival order -> liveStore namespace/name order, which is existing store behaviour, not CS-55 behaviour) and to the empty-chip assertion (`pods-empty` is rendered instead of the table, so asserting zero `pod-row-*` is equivalent to the old `[]`). The assertions that test CS-55 behaviour are unchanged: Status ASC/DESC orders, OR/AND semantics (set membership still asserted), Esc clears, no-resubscribe, Copy-as-kubectl. The OR-filter order change is the same store-order effect. Acceptable as an ack. NIT: the stale `ROWS` comment "arrival order deliberately NOT severity order" is still true only for the input, fine.

## NON-BLOCKING (-> CS-H2)
- LOW `podStatusSort.ts` (comparePodStatus): non-transitivity. Equal case-folded text returns 0 on text and falls to ns/name even if `toneOfStatus` (case-sensitive `WORD_TONE`) gives different tones (e.g. "Error" vs "error"). With a third status whose rank lies between them, order can be inconsistent. Real k8s status strings have canonical case and tone is a function of exact text, so exposure is near zero; the effect is only an unstable order of odd rows, no crash (Array#sort tolerates it). Fix if desired: compare ranks first, then folded text, then raw text, then ns/name.
- LOW `statusChips.ts`: `s.includes("Error")` is case-sensitive and may classify unrelated words containing "Error" (e.g. "ErrImagePull" is intended; custom words are rare). Matches design; consider a documented word list.
- NIT `PodsStatusChips.tsx`: chip count is not part of the accessible name context (reads "Running 3"); consider `aria-label`. Pressed icon has no text alternative but `aria-pressed` carries the state.
- NIT `App.tsx`: `visibleRows` nested ternary is getting long; extract a helper in CS-H2.
