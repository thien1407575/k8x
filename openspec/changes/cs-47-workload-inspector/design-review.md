# CS-47 — G1 design review (Opus, #52 self-approve)

Base: worktree synced with `ai/cc/p1-integration` (234ee9d): "Already up to date", no conflicts.

## Reds
`pnpm exec vitest run src/lib/inspect/workload src/lib/topology/healthOverlay.test.ts --maxWorkers=2`: 5 files failed, 57 tests failed, 1 passed (58). All failures are the stub `Error("not implemented (CS-47 slice 47-1)")`, i.e. missing behaviour, not import or fixture errors. Nothing passes early, so no overlap with merged work.

## Overlaps with merged / parallel work
- CS-46 (merged): frame, tabs, `badge` slot and Related `children` slot exist (`inspectorModelOf` input `badge?: ModelBadge`). Design builds on them unchanged. OK.
- CS-52 (merged): no overlap (settings IA).
- CS-55 (merged): `TONE_RANK` / `statusTone.ts` reused for Health sort. OK.
- CS-48 (parallel, not merged): both edit `ObjectInspector.tsx` (badge, kind blocks), `ResourceTable.tsx` and `App.tsx`. Disjoint kinds, additive hooks; whoever merges second rebases (serial UI lane).

## Findings and fixes (committed fdbf558)
1. `TONE_VIEW` is private to `ResourceTable.tsx`; design said "existing TONE_VIEW" while 47-2 may not edit ResourceTable. Fixed: new shared `HealthChip.tsx` in 47-2, imported by 47-3. (design §2, tasks 47-2)
2. OQ6 premise false: `openLogs(pod: PodRef)` exists in App (CS-15). Ruled: wire `onOpenLogs`, do not omit. (tasks 47-2)
3. Demo fixture names: the mock has `payments-db` (StatefulSet), not `checkout-db-0`. Fixed in tasks 47-3.

## Binding conditions
- C1 Build on the merged CS-46 frame; `inspectorModel.ts` / `InspectorFrame.tsx` untouched.
- C2 Health chip = `HealthChip` (icon + text + tone), never colour alone; Logs icon-only with `aria-label`, >= 24 px, focus ring (#57).
- C3 The synthetic Health column in `ResourceTable` must not use `extraColumns` (text-only `UsageCell`, owned by usage columns) and must respect column prefs/hide and CS-44 defaults; `TONE_VIEW`, sort and selection behaviour unchanged. Highest-risk edit: rebase first, additive only.
- C4 No workload call from non-workload inspectors; no cluster/context parameters anywhere (#34); no new IPC, no deps (#36).
- C5 CS-48 ordering: 47-2/47-3 rebase onto whichever of CS-48 slices merged first; no edits to CS-48 `kindBlocks` / `KindBlocks.tsx`.

## Rulings on open questions (provisional)
1 ship selector + naming heuristic, exact ownership is a future Rust change. 2 "not computed for <zone>". 3 label UTC. 4 accept, default-visible and hideable. 5 accept, say "last hour". 6 wire `onOpenLogs` (see finding 2). 7 accept.

## Checks
Zone C only (no Zone A/B path in any Allowed list). Allowed files verified to exist (`ObjectInspector.tsx`, `ResourceTable.tsx`, `TopologyPanel.tsx`, `demoMatrix.ts`, `App.tsx`, workload stubs). WARNING_EVENTS_FIELD_SELECTOR, `listResourceTable` fieldSelector/labelSelector/allNamespaces exist. No open HIGH issue.

VERDICT: APPROVED
Reviewed-Commit: fdbf558fd9df132121850d08743b2142910fd23c
