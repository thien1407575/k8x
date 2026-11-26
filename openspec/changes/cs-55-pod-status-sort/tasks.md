# CS-55 — Tasks: sort pods by Status

Spec: `proposal.md` (Decided), `design.md` (frozen §2), `specs/pod-status-sort/spec.md`, `feature.md`, `ui-ux.md`. Branch `ai/cc/cs-55-pod-status-sort`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test is reported, not edited. Never touch Zone A, `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/package.json`, lockfiles.

## Slice table

| Slice | Zone | Lane | Implementer | Review |
|---|---|---|---|---|
| 55-1 Pods Status header sort (A) + status chips (B) | C | ui | Sonnet | Claude (design §5) |

## 55-1 — Status header sort (A) and status chips (B) (UI)

Allowed files (exact):
- `ui/src/lib/table/podStatusSort.ts` (stub exists, red; fill the body, signature frozen)
- `ui/src/lib/filter/statusChips.ts` (stub exists, red; fill the bodies, signatures frozen)
- `ui/src/components/PodsStatusChips.tsx` (stub exists, red; fill the component, props frozen)
- `ui/src/components/PodsTable.tsx` (`PodsStatusSort`, `statusSort` prop, Status header button + `aria-sort`; nothing else)
- `ui/src/App.tsx` (only: part A `podsStatusSort` state, `handleStatusSort`, the four clear-others lines, `activeStatusSort`, `visibleRows` branch, `sort=` expression, `statusSort` prop on `PodsUsageTable`; part B `podsStatusChips` state, `activeStatusChips`, `handleToggleStatusChip`, the `setPodsStatusChips(null)` line in `handleClear`, the `typedRows` / `statusChipCounts` / `filteredRows` lines, the `<PodsStatusChips />` element under `<FilterBar />`, and their imports)

Red tests (planner-owned, read-only; new files):
- `ui/src/lib/table/podStatusSort.test.ts`
- `ui/src/components/PodsTable.cs55.test.tsx`
- `ui/src/App.cs55.test.tsx`
- `ui/src/lib/filter/statusChips.test.ts`
- `ui/src/components/PodsStatusChips.test.tsx`
- `ui/src/App.cs55-chips.test.tsx`

Tasks:
- [ ] 1.1 Fill `comparePodStatus` per design §2.1 using `TONE_RANK` / `toneOfStatus` (import, never copy).
- [ ] 1.2 `PodsTable`: `statusSort` prop, Status header button (`pods-sort-status`), `aria-sort`, wired into the existing branch chain next to ports/usage.
- [ ] 1.3 `App`: state, handler (clone `handlePortsSort`), exclusivity in the four other handlers, sorted rows, `sort=` null while active, prop on `PodsUsageTable`.
- [ ] 1.4 Fill `statusChipOf` / `applyStatusChips` / `countStatusChips` / `toggleStatusChip` per design §2.4 (use `toneOfStatus` for the failing group; no regex from cluster text; own-property/`switch` lookups only).
- [ ] 1.5 Fill `PodsStatusChips` per design §2.5 (group, four buttons, `aria-pressed`, counts, 24px target, focus ring, non-colour pressed cue).
- [ ] 1.6 `App` part B per design §2.6: App-owned keyed state, toggle handler, `handleClear` clears it, chip pipeline before the sorts, element under `FilterBar`. No `route.ts` / `FilterBar.tsx` / `statusTone.ts` edit.

Checks: `just ui-check` (the six red files green; every existing test green, including the `status:X` column-filter tests), `just guard`.

DoD: acceptance tests green; no existing test edited; diff confined to the allowed files; `PodsUsageTable.tsx`, `FilterBar.tsx`, `route.ts`, `statusTone.ts`, `columns.ts` untouched; Copy-as-kubectl output unchanged by chips.

## Open questions

- **OQ-1** Ready (n/m) numeric sort. Recommendation: not in this change (needs ratio semantics: x/y vs x only; pods with 0/0), follow-up CS if the maintainer wants it.
- **OQ-2** Should the status sort survive a tab switch / restart? Recommendation: no, same as CPU/MEM/Ports (App state per tab key, not persisted).
- **OQ-3** `desc` meaning. Recommendation: `desc` = healthy first (reverse severity); the default first click (`asc`) puts broken pods on top, which is the use case.
- **OQ-4** Round-trip the chips in the tab route (`route.ts`, separate key such as `st=failing,pending`)? Recommendation: yes, as a follow-up CS (needs a `ROUTE_PARAMS` key, `FilterAst`/`canonicalFilter` and codec tests, and a decision on whether Esc/Clear also drops it); this change keeps App-owned state, which already survives reconnect, refresh and typed filters of the same activity but not an app restart or history navigation.
- **OQ-5** Per-chip counts. Recommendation: keep (shown over the rows left by the typed filter, before the chips); drop only if the maintainer finds the row noisy.
- **OQ-6** `Terminating` / `Unknown` (warn tone, not "pending"): in no chip. Recommendation: keep out; a fifth chip is not allowed, and mixing them into Pending would mislabel stuck deletions. Typed `status:Terminating` still works.
- **OQ-7** `Running` chip = status word only, not "ready". Recommendation: keep; use `ready!=n/n` for running-but-not-ready pods.
- **OQ-8** Statuses with no tone and no `Error` (e.g. `InvalidImageName`) are in no chip. Recommendation: extend `WORD_TONE` in a CS-35 follow-up rather than special-casing here.
