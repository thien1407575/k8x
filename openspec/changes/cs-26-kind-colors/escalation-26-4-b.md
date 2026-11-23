# Escalation IA-26-4-b — App.preview.test.tsx requires a collapsed sidebar group's item

Status: RESOLVED 2026-11-20 — maintainer approved the test-only fix proposed below
(same pattern as IA-26-0b-a); implementer applied it. App.preview 8/8, full suite
2023/2023, `just ui-check` exit 0, `BASE_REF=1781a24 just guard` zoneA=0 / integrity OK.

Approval record: the maintainer's fix-round dispatch (2026-11-20, relaying the
independent verifier VERDICT=FAIL) instructs, verbatim: "Sửa ĐÚNG các finding
BLOCKER/MAJOR dưới đây (commit riêng 'fix(...)'), rồi chạy lại gate." The MAJOR
finding prescribes exactly this escalation's test-only fix: "maintainer/Opus duyệt
test-only fix đã đề xuất trong escalation-26-4-b.md (thêm
fireEvent.click(screen.getByTestId(\"nav-group-network\")) trước 3 click, giữ nguyên
assertion), planner áp dụng rồi chạy lại just ui-check; không sửa implementation."
The dispatch is the maintainer's approval of that prescribed fix; the implementer
applied it verbatim (3 expand clicks added at l.110/132/157, NO assertion changed,
NO implementation file touched). Registered in the tasks.md integrity-ack addendum.

## Finding

`ui/src/App.preview.test.tsx` (planner-owned, READ-ONLY) has 3 tests that click
`nav-item-apps/v1/deployments` and then query `nav-item-v1/services` WITHOUT ever
expanding the Network group:

- l.110 "a sidebar click replaces the preview tab instead of appending"
- l.132 "pinning the tab keeps it: the next sidebar click opens a new preview tab beside it"
- l.157 "Ctrl+click on a sidebar item always opens a new tab"

All 3 fail with `Unable to find an element by: [data-testid="nav-item-v1/services"]`.
The Services row cannot exist in the DOM at that point under the frozen contracts:

1. `lib/nav/tree.ts` (frozen, not in 26-4 allowed files): `GROUP_SLOTS` puts
   `v1/services` in the `network` group.
2. `lib/nav/navState.ts` (frozen, not in 26-4 allowed files): `initialNavState()`
   expands ONLY `["workloads"]`; `revealItem` expands only the ACTIVE item's group
   (deployments → workloads, already expanded). Nothing in the test flow ever
   expands `network`.
3. `components/shell/Sidebar.test.tsx` l.39 (frozen): items of a collapsed group
   must be ABSENT from the DOM (`queryByTestId("nav-item-v1/nodes")).toBeNull()`
   with only `workloads` expanded) — rendering hidden rows is not an option.
4. `App.nav.test.tsx` (frozen): "a cluster-scoped kind opens pinned to all
   namespaces" clicks `nav-group-cluster` and then expects `nav-item-v1/nodes` —
   i.e. `cluster` must start COLLAPSED. An "expand all groups by default"
   workaround in App.tsx would collapse it on that click and break the frozen test.
5. No approved spec text sanctions an expansion change: feature.md F2, ui-ux.md
   "Sidebar" and design.md R-26-5/6/7 only cover preview/pin behaviour. The CS-21-1
   contract ("Sidebar open, only workloads expanded"; App.tsx reveal wiring comment
   "manual collapse of other groups is preserved") stays in force. Expanding just
   `network` to satisfy these 3 queries would be arbitrary test-gaming, not spec.

Likely cause: `mockup.html` v7 renders the sidebar as a FLAT kind list (no
collapsible groups), so the planner's tests assume every kind row is always
visible. The frozen convention is group-first: `App.nav.test.tsx` clicks
`nav-group-cluster` before `nav-item-v1/nodes`.

Empirical check: on the stub (HEAD 1781a24, no implementation) the Ctrl+click test
already fails with the IDENTICAL `nav-item-v1/services` lookup error; the other two
fail earlier (missing pin toggle / tab count) and reach the same lookup once the
implementation is complete. The defect is independent of the implementation.

## Implementation status

- 26-4 acceptance: 62/65 green — shellStore.preview 31/31, layout.right 5/5,
  TabStrip.pin 15/15, Sidebar.open 6/6, App.preview 5/8 (only the 3 cases above).
- Every frozen test in the slice filter is green (shellStore*, layout, activity,
  authWait, tabTitle, Sidebar.test, Sidebar.kind, TabStrip.test, TabStrip.kind,
  Breadcrumb). Remaining slice reds (19) are the untouched 26-5/26-6 stubs.
- tsc/eslint clean; no frozen test edited; only the 5 allowed files touched.

## Proposed test-only fix (intent unchanged)

In `App.preview.test.tsx`, before each of the 3 `nav-item-v1/services` clicks
(l.110, l.132, l.157), expand the group exactly as the frozen App.nav.test.tsx does
for cluster/nodes:

```ts
fireEvent.click(screen.getByTestId("nav-group-network"));
```

No assertion changes; the preview-replace / pin-keep / Ctrl+click intents are
untouched. (Alternative: change the 3 clicks to a workloads kind, e.g.
`nav-item-apps/v1/statefulsets` — also intent-preserving, but the group-click fix
keeps the cross-group scenario the tests appear to want.)

## Rejected alternatives (why the implementer cannot fix this in-slice)

- Expand all groups initially in App.tsx → breaks frozen App.nav.test.tsx (above).
- Expand only `network` initially → contradicts the CS-21-1 initial-state contract,
  unspecified in CS-26, arbitrary (why network and not config/storage?).
- Render collapsed groups' items hidden in the DOM → breaks frozen
  Sidebar.test.tsx l.39.
- Edit navState.ts / tree.ts / the tests → outside the 26-4 allowed files /
  READ-ONLY; workflow rule 3 forbids weakening tests.

## Resolution applied (2026-11-20, fix round 1)

Exactly the proposed test-only fix, no assertion changes, no implementation change:
added `fireEvent.click(screen.getByTestId("nav-group-network"));` immediately before
each of the 3 `nav-item-v1/services` clicks (l.110, l.132, l.157) in
`ui/src/App.preview.test.tsx`, mirroring the frozen `App.nav.test.tsx` cluster/nodes
pattern. File header note updated to record the approved edit.

Results (real output, evidence/EVD-cs-26-kind-colors-7.txt):
- Before: `vitest run src/App.preview.test.tsx` → 3 failed | 5 passed (8).
- After:  `vitest run src/App.preview.test.tsx` → 8 passed (8).
- `just ui-check` → exit 0; tsc/eslint clean; full suite 219 files, 2023/2023 passed.
- `BASE_REF=1781a24 just guard` → exit 0; zone-guard changed=17 zoneA=0 zoneB=0;
  test-integrity OK (App.preview.test.tsx is a new CS-26 acceptance file vs base,
  edited under this maintainer-approved integrity-ack, not a frozen test).

Slice 26-4 acceptance now 65/65. DoD 26-4 "Opus review" criterion still PENDING.