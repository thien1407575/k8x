# cs-ui-q3-design-refresh — Tasks

> Branch: `ai/cc/cs-ui-q3-design-refresh` (base `ai/cc/p1-integration` @ `66dae06e`). One slice per worker, in the order below. Zone C only.
> Gate (DECISIONS #28/#52): `design-review.md` `VERDICT: APPROVED` bound to the reviewed commit before code. Planner does not write it.

## Allowed files (exact), per slice

Common to every slice: tick Steps/DoD in this file.

- **q3-1**: `ui/src/index.css`
- **q3-2**: `ui/src/components/PodsTable.tsx`, `ui/src/components/ResourceTable.tsx`
- **q3-3** (after q3-2, both edit `PodsTable.tsx`): `ui/src/components/icons/IconButton.tsx`, `ui/src/components/list/RowMenu.tsx`, `ui/src/components/PodsTable.tsx`
- **q3-4**: `ui/src/components/list/ListFrame.tsx`, `ui/src/components/PodsStatusChips.tsx`, `ui/src/App.tsx` (only `scopeLabel`, the live status tone, and moving the chips from the `filter` slot to the `toolbar` slot of the Pods `ListFrame`)
- **q3-5**: `ui/src/components/ContextPicker.tsx`, `ui/src/components/shell/Sidebar.tsx`
- **q3-6**: `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/inspector/frame/InspectorFrame.tsx`
- **q3-8** (after q3-7): `ui/src/components/inspector/frame/InspectorFrame.tsx`, `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/inspector/ObjectInspector.tsx`, `ui/src/components/inspector/InspectorEnvironment.tsx`, `ui/src/components/inspector/InspectorPodConfig.tsx`, `ui/src/components/inspector/InspectorPodSpec.tsx`, `ui/src/components/portForward/PortForwardDialog.tsx`, `ui/src/components/portForward/ServicePortPopover.tsx`, `ui/src/components/terminal/PodExecPicker.tsx`, `ui/src/components/yaml/ManifestEditor.tsx`
- **q3-7** (after q3-6; optional; shares files with q3-6): `ui/src/lib/metrics/usage.ts` (only `NO_VALUE`), `ui/src/App.tsx`, and the em-dash literal sites in `ui/src/components/inspector/InspectorUsage.tsx`, `InspectorView.tsx`, `object/NodePods.tsx`, `object/ObjectBody.tsx`, `object/ServiceEndpointsSection.tsx`, `ObjectInspector.tsx`, `workload/ConditionsTable.tsx`, `workload/WorkloadOverview.tsx`, `workload/WorkloadSections.tsx`, `ui/src/components/metrics/HistoryChart.tsx`, `ui/src/components/PodsTable.tsx`, `ui/src/components/PodsUsageTable.tsx`, `ui/src/components/workload/RolloutPanel.tsx`

READ-ONLY (planner-owned acceptance tests, never edit):
`ui/src/index.refresh.css.test.ts`, `ui/src/App.refresh.header.test.tsx`, `ui/src/nilGlyph.test.ts`, `ui/src/monoWeight.test.ts`, `ui/src/components/PodsTable.refresh.test.tsx`, `ResourceTable.refresh.test.tsx`, `PodsTable.rowActions.test.tsx`, `PodsStatusChips.refresh.test.tsx`, `ContextPicker.ghost.test.tsx`, `icons/IconButton.ghost.test.tsx`, `list/RowMenu.ghost.test.tsx`, `list/ListFrame.refresh.test.tsx`, `shell/Sidebar.helmAlign.test.tsx`, `inspector/InspectorView.refresh.test.tsx`; every other existing `*.test.ts(x)`; `ui/src/testing/**`.

FORBIDDEN: Zone A (`zones.toml`), `crates/**`, `ui/package.json`, `ui/pnpm-lock.yaml`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `docs/vi/TASKS.md`; new dependency; hex colour outside the token blocks (ESLint C1); glyph icons (#36); removing a test id, role or aria-label; `opacity-0` or `tabindex=-1` on a row action; `console.*`.

## Steps

- [x] 0. Planner: docs + red tests (`[red]` commits) + `IconButton` stub.
- [x] 1. Design gate: `design-review.md` APPROVED bound to commit.
- [x] 2. q3-1 tokens, fonts, tint: `cd ui && pnpm exec vitest run src/index.refresh.css.test.ts src/index.css.test.ts src/kindColors.css.test.ts`
- [x] 3. q3-2 neutral status + grid: `pnpm exec vitest run src/components/PodsTable src/components/ResourceTable`
- [x] 4. q3-3 ghost buttons: `pnpm exec vitest run src/components/icons src/components/list src/components/PodsTable`
- [x] 5. q3-4 header: `pnpm exec vitest run src/App.refresh.header.test.tsx src/App.subset.test.tsx src/App.live.test.tsx src/components/list src/components/PodsStatusChips`
- [x] 6. q3-5 picker + sidebar: `pnpm exec vitest run src/components/ContextPicker src/components/shell`
- [x] 7. q3-6 inspector: `pnpm exec vitest run src/components/inspector`
- [x] 8. q3-7 nil glyph (optional): `pnpm exec vitest run src/nilGlyph.test.ts`
- [x] 8b. q3-8 mono weight: `pnpm exec vitest run src/monoWeight.test.ts src/components/inspector`
- [x] 9. `just ui-check` and `just guard` (zoneA=0, zoneB=0, test-integrity clean)
- [x] 10. Evidence EVD-cs-ui-q3-1 (deferred pre-demo, DECISIONS #32), EVD-cs-ui-q3-2 (logs: `evidence/EVD-cs-ui-q3-design-refresh-2.txt`)
- [ ] 11. Claude review (a11y checklist: status not colour-only, focus ring, 24px targets, reduced motion, both themes)

## Verification

```
cd ui && pnpm exec vitest run <files above>     # per slice
just ui-check                                   # tsc + eslint + vitest, all green
just guard                                      # zone-guard + test-integrity
```
No Rust build. `just check` is not required (no Rust touched).

## Definition of Done

- Every red test of the slice is green; every pre-existing test is green and unedited.
- `just ui-check` and `just guard` pass; no ESLint disable added.
- A11y invariants hold (status has dot + text, focus ring unchanged, `min-h-hit`, reduced-motion block unchanged, AA on both themes).
- Rulings R-1..R-3 respected (see proposal).

## State at the `[red]` commits (measured: `pnpm exec vitest run <file>`)

| Slice | Red test file | Red / total | First failure (right reason) |
|---|---|---|---|
| q3-1 | `src/index.refresh.css.test.ts` | 23 / 34 | token values still old; `tr.err` rule present; font stacks lack the new families |
| q3-2 | `src/components/PodsTable.refresh.test.tsx` | 4 / 14 | healthy row has `text-ok`; sort button has `px-1`; Restarts `th` not right-aligned; restarts 3 not red |
| q3-2 | `src/components/ResourceTable.refresh.test.tsx` | 1 / 2 | healthy cell carries tone colour |
| q3-3 | `src/components/icons/IconButton.ghost.test.tsx` | 4 / 5 | `ICON_BUTTON_GHOST` still equals the boxed base (border present) |
| q3-3 | `src/components/list/RowMenu.ghost.test.tsx` | 3 / 4 | trigger has `border border-border`; no `group-focus-within`/`group-aria-selected` variants |
| q3-3 | `src/components/PodsTable.rowActions.test.tsx` | 1 / 1 | Logs button boxed, no restore variants |
| q3-4 | `src/App.refresh.header.test.tsx` | 3 / 4 | `pods-scope` present; `live-status` has `text-ok`; chips inside `<header>` |
| q3-4 | `src/components/PodsStatusChips.refresh.test.tsx` | 2 / 3 | `sky-`/`slate-` palette and `dark:` classes |
| q3-4 | `src/components/list/ListFrame.refresh.test.tsx` | 1 / 1 | hint is `text-xs text-faint`, not `sr-only` |
| q3-5 | `src/components/ContextPicker.ghost.test.tsx` | 1 / 1 | select has `border border-border bg-panel` |
| q3-5 | `src/components/shell/Sidebar.helmAlign.test.tsx` | 2 / 2 | Helm `gap-1.5` vs group `gap-1`; `border-l-2` |
| q3-6 | `src/components/inspector/InspectorView.refresh.test.tsx` | 3 / 3 | `truncate` on name; boxed chip; bordered container card |
| q3-7 | `src/nilGlyph.test.ts` | 1 / 2 | em-dash string literals in UI files |
| q3-8 | `src/monoWeight.test.ts` | 1 / 2 | 11 `mono` + `font-semibold/medium` sites |

Total red: 50. Green guards inside the new files (AA contrast, `--spacing-hit`, reduced-motion block, focus ring, tabular-nums, reconnecting stays warn, ARIA state) must stay green.

Existing-suite note: stub `IconButton.tsx` adds an ignored `variant` prop; `pnpm exec tsc --noEmit` is clean at the red commits.

Checks at the last `[red]` commit: full `pnpm exec vitest run` = 50 failed (exactly the red tests above) / 5083 passed (no pre-existing test broken); `pnpm exec tsc --noEmit` clean; eslint clean on all 14 new test files; `BASE_REF=66dae06e just guard` zoneA=0 zoneB=0, test-integrity OK.
