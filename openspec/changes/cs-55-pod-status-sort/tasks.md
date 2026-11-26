# CS-55 — Tasks: sort pods by Status

Spec: `proposal.md` (Decided), `design.md` (frozen §2), `specs/pod-status-sort/spec.md`, `feature.md`, `ui-ux.md`. Branch `ai/cc/cs-55-pod-status-sort`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no `unsafe`, no `unwrap`/`expect`/`panic!`. Never edit existing tests: a failing existing test is reported, not edited. Never touch Zone A, `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/package.json`, lockfiles.

## Slice table

| Slice | Zone | Lane | Implementer | Review |
|---|---|---|---|---|
| 55-1 Pods Status header sort | C | ui | Sonnet | Claude (design §5) |

## 55-1 — Status header sort (UI)

Allowed files (exact):
- `ui/src/lib/table/podStatusSort.ts` (stub exists, red; fill the body, signature frozen)
- `ui/src/components/PodsTable.tsx` (`PodsStatusSort`, `statusSort` prop, Status header button + `aria-sort`; nothing else)
- `ui/src/App.tsx` (only: `podsStatusSort` state, `handleStatusSort`, the four clear-others lines, `activeStatusSort`, `visibleRows` branch, `sort=` expression, `statusSort` prop on `PodsUsageTable`)

Red tests (planner-owned, read-only; new files):
- `ui/src/lib/table/podStatusSort.test.ts`
- `ui/src/components/PodsTable.cs55.test.tsx`
- `ui/src/App.cs55.test.tsx`

Tasks:
- [ ] 1.1 Fill `comparePodStatus` per design §2.1 using `TONE_RANK` / `toneOfStatus` (import, never copy).
- [ ] 1.2 `PodsTable`: `statusSort` prop, Status header button (`pods-sort-status`), `aria-sort`, wired into the existing branch chain next to ports/usage.
- [ ] 1.3 `App`: state, handler (clone `handlePortsSort`), exclusivity in the four other handlers, sorted rows, `sort=` null while active, prop on `PodsUsageTable`.

Checks: `just ui-check` (the three red files green; every existing test green), `just guard`.

DoD: acceptance tests green; no existing test edited; diff confined to the allowed files; `PodsUsageTable.tsx` untouched (it forwards props).

## Open questions

- **OQ-1** Ready (n/m) numeric sort. Recommendation: not in this change (needs ratio semantics: x/y vs x only; pods with 0/0), follow-up CS if the maintainer wants it.
- **OQ-2** Should the status sort survive a tab switch / restart? Recommendation: no, same as CPU/MEM/Ports (App state per tab key, not persisted).
- **OQ-3** `desc` meaning. Recommendation: `desc` = healthy first (reverse severity); the default first click (`asc`) puts broken pods on top, which is the use case.
