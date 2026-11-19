# Escalation IA-26-4-b — App.preview.test.tsx requires a collapsed sidebar group's item

Status: OPEN 2026-11-20 — implementer stopped per workflow rule 3 / 00-rules (spec
contradiction). Needs a maintainer/Opus decision (test-only fix proposed below, same
pattern as IA-26-0b-a). Slice 26-4 is otherwise complete: 62/65 acceptance green, all
frozen tests green, tsc/eslint clean.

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