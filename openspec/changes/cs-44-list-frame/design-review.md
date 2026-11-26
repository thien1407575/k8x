# cs-44-list-frame — G1 design review (Opus, 2026-11-26)

Reviewed (docs @ 5ca9fa1, reds @ 0a4ab2a): proposal.md, design.md (frozen §1-§11), tasks.md, ui-ux.md, feature.md, specs/list-frame/spec.md and the seven [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (UI; no Zone A/B file, no IPC, no Rust; design §11).

## Sync
`git merge --no-edit ai/cc/p1-integration` was clean (CS-42, CS-45, CS-46, CS-55 now in the branch).

## Facts spot-checked in code (cs-44 @ HEAD, after the sync)
- `ListFrame.tsx:11` `ListFrameProps`, default export only; no table uses it. OK.
- `tree.ts:64` `GROUP_SLOTS` exists (the additive `staticKindLabel` reads it). `kindMeta.ts:85` `kindMetaOfGvr`, `:133` `toolKindMeta`. `tabTitle.ts:34` `tabTitleParts`. `listState.ts:32,44` `deriveListState` / `listStateMessage`. OK.
- `FilterBar.tsx:241` hard-coded placeholder. `age.ts:6` private `DASH`. `ResourceTable.tsx:1139` raw `target.gvrKey` title. `PodsTable.tsx:751` conditional `<BulkBar>`. OK.
- `TabStrip.tsx:386` renders `parts.kindShort` (was :379 before CS-46). `App.tsx:5010` `renderPodsView` (was ~4953). Line refs updated in the docs.

## Overlap with merged work (now binding)
- **CS-55** put `PodsStatusChips` under the Pods `FilterBar` (`App.tsx:5083`) and added `statusSort` to `PodsTable`. Design §8 now says: chips stay in the `filter` group under the input, unchanged; `statusSort` at the mount is kept; `PodsColumnsMenu` moves into `controls`. `App.cs55.test.tsx` and `App.columns.test.tsx` were added to the 44-2 Integrity-ack scan list.
- **CS-45** delivered the `IconButton` 24px hit target, `isMonoColumn` in `ResourceTable`, and the `RowMenu` hit target. CS-44 builds on them: 44-1 must keep `isMonoColumn` on cells and keep `ResourceTable.font.test.tsx` and `RowMenu.hit.test.tsx` green.
- **CS-46** added `frameOwnsClose` to `TabStrip`. 44-3 changes only the `kind` line (`:386`).
- No red already passes. Nothing in the CS-44 scope was delivered by CS-45/46/55.

## Red-test verification (executed at G1)
`pnpm exec vitest run` on the seven files: **7 files failed, 35 tests failed, 10 passed** (the 10 are the declared guards). Each failure is for the right reason: stub throws ("not implemented"), `tabKindLabel is not exported`, missing `bulk-slot` / `resource-*` / `pod-warning-*` elements, two Actions headers, a missing Warning header. No import or fixture errors.

## Assessment
- ListFrame slot design keeps every pinned `resource-*` id through `testIdPrefix`, and keeps `bulk-bar` for the live bar only, so `BulkTables.test.tsx` stays green. The bulk slot is mounted only when there is a checkbox column (fixes the ClusterRoles case). Good.
- `kindTitle` reuses `GROUP_SLOTS`; there is no second label table. Pluralisation rules are explicit and tested.
- Warning column: read-only reuse of `listResourceTable` on `v1/events` with `fieldSelector=type=Warning`. One call per load and per 60 s tick, never per row. Skipped when the column is hidden. Errors are silent. Cluster text renders only as text and `title`. The apiserver event Table printer emits `Type`/`Reason`/`Object`/`Message` with `Object` = `<lowercase kind>/<name>`, which matches the assumption. Task 2.0 still confirms it on Kiri.
- #57: Refresh, Density, Wide, Copy kubectl and Logs are icon-only `IconButton`s. Columns keeps its text: CS-38 K7 is pinned by tests, no `columns` icon exists, and the #57 carve-out covers it. This differs from the mockup's `cols` icon; ui-ux.md now records the exception. #36: no dependency. #40/#50/#51/#55: no write path touched.
- a11y: the title stays `<h2>`, the count is a polite live region, the filter hint goes through `aria-describedby`, and the Actions header has sr-only text. LOW: the Warning message is available only as a `title` tooltip, which keyboard users cannot reach. It is also on the inspector Events tab, so this is accepted.

## Rulings on open questions (provisional, recommended options)
OQ-1 Keep `<none>` for labels and `cellText` (pinned). Revisit in a polish CS.
OQ-2 Extras go after Density/Columns: Pods `Refresh, Columns, Density`; generic `Refresh, Columns, Wide`.
OQ-3 The Nodes/Events wrap fix is a separate small CS.
OQ-4 The Warning column is visible by default. The App header-list Integrity-ack was declared in advance.
OQ-5 The sidebar keeps the singular CRD `Kind` for now. Follow up in CS-53/polish.
OQ-6 Accept the events fetch cost. Skip it when the column is hidden.

## Binding conditions for the slices
1. 44-2: before editing `App.tsx`, rebase onto the current `ai/cc/p1-integration`. Keep the CS-55 chips, `statusSort` and their tests green. Edit only inside `renderPodsView`, plus the one top-level `usePodWarnings` call (rules of hooks: not inside `renderPodsView`).
2. 44-1: keep CS-45 `isMonoColumn` and the `ResourceTable.font.test.tsx` expectations.
3. 44-3: touch only the `tab-kind` line of `TabStrip.tsx`.
4. Do not edit tests. The reviewer applies the declared Integrity-acks.

VERDICT: APPROVED
Reviewed-Commit: 5ca9fa165aa18666530bc2b0b526fc1a9966c774

## Integrity acks (G2)
Reviewed by the G2 reviewer on 2026-11-27 (edits applied by the slice worker in 520d92c; each only changes the expectation the design dictates, no scenario weakened).

| Id | File:line | Change | Result |
|---|---|---|---|
| A-1 | `ui/src/components/ResourceTable.test.tsx:146` | `apps/v1/deployments` -> `Deployments` (design §9, friendly title) | ACCEPT |
| A-2 | `ui/src/lib/table/podColumns.test.ts` (+1 line) | `warning` after `restarts` in `POD_COLUMN_IDS` (design §8, OQ-4) | ACCEPT |
| A-3 | `ui/src/lib/table/podColumns.cs40.test.ts` (+1 line) | same id list, same position | ACCEPT |
| A-4 | `ui/src/components/shell/TabStrip.kind.test.tsx:58,60,62,64` | `deploy/svc/logs/sec` -> `Deployments/Services/Logs/Secrets` (design §10) | ACCEPT |
| A-5 | `ui/src/components/shell/TabStrip.kind.test.tsx:113` | `cm` -> `ConfigMaps`; the XSS (no `<img>`) assertion on line 112 is untouched | ACCEPT |
| A-6 | `ui/src/components/shell/TabStrip.terminal.cs51.test.tsx:59` | `term` -> `Terminal` (design §10, `toolKindMeta` label). UNDECLARED in tasks.md; accepted because design §10 mandates the full name and the name/duplicate assertions (`checkout`, `checkout (2)`) are unchanged. NIT: the `it(...)` title still says `term` -> CS-H2. | ACCEPT |
