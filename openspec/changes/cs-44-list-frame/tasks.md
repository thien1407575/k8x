# CS-44 — Tasks: shared ListFrame + list header (folds CS-35c)

Spec: `proposal.md`, `design.md` (frozen: §1 ListFrame, §2 BulkBar, §3 FilterBar, §4 kindTitle, §5 emptyGlyph, §6 podWarnings, §7 PodsTable, §8 Pods header, §9 ResourceTable, §10 tab names), `specs/list-frame/spec.md`, `ui-ux.md`, `feature.md`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Zone C throughout; reviewer: Claude (no `security-reviewer`: no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 44-1 ListFrame slots, FilterBar placeholder, glyph, kindTitle, bulk slot, ResourceTable adoption | C | ui | Sonnet | red tests below | Claude |
| 44-2 PodsTable (Warning, one Actions) + Pods header + warnings hook | C | ui | Sonnet | 44-1 | Claude |
| 44-3 Full tab names | C | ui | Sonnet | 44-1 (`kindTitle`) | Claude |

Serial UI lane. 44-2 touches the hot `App.tsx`: rebase onto `p1-integration` first. 44-3 is tiny: fold it into 44-2's PR if 44-2 lands quickly.

## Pre-declared Integrity-ack (existing tests this change knowingly breaks)

Report each as an Integrity-ack with file:line; the reviewer (not the implementer) edits the assertion. Everything not listed must stay green.

| Slice | File:line | Why it must change |
|---|---|---|
| 44-1 | `ui/src/components/ResourceTable.test.tsx:146` | pins `resource-title` to contain the raw `apps/v1/deployments`; the friendly title is the point of this CS. New expectation: `Deployments`. |
| 44-3 | `ui/src/components/shell/TabStrip.kind.test.tsx:58,60,62,64,113` | pin the short labels `deploy`, `svc`, `logs`, `sec`, `cm`; new expectations: `Deployments`, `Services`, `Logs`, `Secrets`, `ConfigMaps`. |
| 44-2 | App tests that compare the full Pods header list (grep `columnheader` in `App.podColumns.test.tsx`, `App.usage.test.tsx`, `App.subset.test.tsx`, `App.live.test.tsx`, `App.columns.test.tsx`, `App.cs55.test.tsx` (CS-55, merged), `PodsUsageTable*.test.tsx` when App passes `warnings`) | the Warning column is visible by default (design §8, Open question 4); each affected header list gains `Warning` after `Restarts`. Implementer lists exact file:line; reviewer edits. Tests calling `PodsTable` directly without `warnings` are unaffected. |
| 44-2 | any App test asserting `listResourceTable` call counts / `toHaveBeenCalledTimes` with the events call now present | one extra read-only events call per list load. Grep found none at base in `App.{resources,podColumns,usage,subset}.test.tsx`; list any other hit. |

Known pins that **must NOT change** (the design keeps them green; if one fails, the implementation is wrong):
- `BulkTables.test.tsx:27,31,43`: no `bulk-bar` while nothing is selected (the bulk slot uses `bulk-slot`).
- `table.test.ts:58,180` (`<none>`), `PodsTable.labels.test.tsx:62`, `labels.test.ts:36`.
- `tabTitle.test.ts` (whole-object `toEqual`), `PodsTable.cs40.test.tsx:125-130` (logs hidden → no Actions header), `PodsTable.labels.test.tsx:69` (last header is `Actions`), `FilterBar.test.tsx`.
- All `resource-*` ids (ListFrame `testIdPrefix="resource"`), `pods-scope`, `live-status`, `stale-label`, `refresh-pods`, `density-toggle`.

## 44-1 — ListFrame slots, FilterBar placeholder, glyph, kindTitle, bulk slot, ResourceTable

Allowed files:
- `ui/src/components/list/ListFrame.tsx` (design §1)
- `ui/src/components/list/BulkBar.tsx` (design §2: `h-8` row, notices out of the row)
- `ui/src/components/FilterBar.tsx` (design §3: `placeholder`, `hint` props only)
- `ui/src/components/ResourceTable.tsx` (design §9)
- `ui/src/lib/table/emptyGlyph.ts` (replace the stub bodies, keep names)
- `ui/src/lib/table/age.ts` (import `EMPTY_GLYPH`, drop private `DASH`)
- `ui/src/lib/nav/kindTitle.ts` (replace the stub bodies, keep names)
- `ui/src/lib/nav/tree.ts` (ADDITIVE: `export function staticKindLabel(resource: string): string | null`)

Tasks:
- [x] 1.1 `EMPTY_GLYPH`, `displayCell`; `age.ts` uses the constant.
- [x] 1.2 `staticKindLabel` (additive, backed by `GROUP_SLOTS`); `kindTitle`, `filterPlaceholder`, `FILTER_SYNTAX_HINT` (= today's placeholder text, verbatim, moved out of `FilterBar.tsx:241` and imported back as the default).
- [x] 1.3 `FilterBar`: optional `placeholder`, `hint`; `title` + `aria-describedby`; defaults keep every existing test green.
- [x] 1.4 `ListFrame`: `testIdPrefix`, `meta`, `controls`, `errorActions`, `notices`, `selectable`, `bulk`, `bare`; exported `BulkSlot` (`min-h-8`); header order per design §1.
- [x] 1.5 `BulkBar`: root `h-8`, no wrap; `bulk-denied` / `bulk-result` rendered below the bar row (fragment); same test ids.
- [x] 1.6 `ResourceTable` renders through `ListFrame` per the design §9 table; title = `kindTitle`; cells via `displayCell`; header controls order `Refresh, Columns, Wide`. Keep `resource-view`, `resource-scroll`, key handlers and virtualisation untouched.
- [x] 1.7 Report the `ResourceTable.test.tsx:146` Integrity-ack.

Checks: `just ui-check` (red files `emptyGlyph.test.ts`, `kindTitle.test.ts`, `ListFrame.cs44.test.tsx`, `FilterBar.placeholder.test.tsx` red → green; every existing test green except the declared ack), `just guard`.
DoD: acceptance green; no new dependency; no `any`; ESLint clean; `git diff --stat` shows only allowed files; no `dangerouslySetInnerHTML`.

## 44-2 — PodsTable + Pods header + warnings

Allowed files:
- `ui/src/components/PodsTable.tsx` (design §7)
- `ui/src/lib/table/podWarnings.ts` (replace the stub body)
- `ui/src/lib/usePodWarnings.ts` (NEW)
- `ui/src/App.tsx` (**only** inside `renderPodsView`, ~5010-5135 after the G1 sync with CS-55, plus the one `usePodWarnings` call and the `warnings` prop at the `PodsTable` mount; no other hunk)
- `ui/src/lib/table/podColumns.ts` (ONLY if the column id `warning` must be registered there; additive)
- `ui/src/App.podWarnings.test.tsx` (NEW, implementer-owned, see below)

Tasks:
- [x] 2.0 (manual check needed on Kiri, see EVD-2) FIRST: confirm the real `v1/events` Table column names (`Type`, `Reason`, `Object`, `Message`) and the `pod/<name>` Object format (design §6 assumption). If they differ, stop and escalate to the planner.
- [x] 2.1 `podWarnings` pure join (design §6).
- [x] 2.2 `PodsTable`: `<BulkSlot>` replaces the conditional `BulkBar` mount when `bulk` is given (design §7); `warnings` prop, Warning header/cell after Restarts, hideable; one trailing Actions `<th>`; Logs button and `⋯` share one `<td>`; ports/usage dashes via `EMPTY_GLYPH`.
- [x] 2.3 `usePodWarnings` (design §8): `listResourceTable({group:"",version:"v1",resource:"events",fieldSelector:"type=Warning",…})`; fetch on mount / scope change / refresh, then every `POD_WARNINGS_REFRESH_MS` (60 000); subset mode = one `allNamespaces` call; `enabled` only when the Warning column is visible and the pods view is live; errors → empty map; unmount cancels; no new setting, no logging.
- [x] 2.4 `renderPodsView`: header via `ListFrame` per design §8 (title `Pods`, `meta` = scope + live status + stale, `FilterBar placeholder="Filter pods"`, `controls` = Refresh, Columns, Density). Test ids unchanged.
- [x] 2.5 Write the implementer-owned App test.

Implementer-owned test (`ui/src/App.podWarnings.test.tsx`, follows `App.inspector.test.tsx` setup with a fake `listResourceTable`): (a) a Warning event on a listed pod shows `BackOff` in that row's Warning cell; (b) a pod without events shows `—`; (c) a failing events call leaves the Pods list intact with `—` cells and no error banner; (d) hiding the Warning column makes no events call; (e) the Pods header shows the title `Pods`, placeholder `Filter pods`, and controls in the order Refresh, Columns, Density.

Checks: `just ui-check` (`PodsTable.cs44.test.tsx`, `podWarnings.test.ts` red → green; all existing tests green; any column-count breakage is reported as Integrity-ack with file:line), `just guard`.
DoD: acceptance + implementer tests green; diff only in allowed files; `App.tsx` diff limited to the listed hunks.

## 44-3 — Full tab names

Allowed files:
- `ui/src/lib/shell/tabTitle.ts` (ADD `tabKindLabel`; do not change `tabTitleParts`)
- `ui/src/components/shell/TabStrip.tsx` (line ~386 only: render `tabKindLabel(activity)`; keep CS-46 `frameOwnsClose` as is)

Tasks:
- [x] 3.1 `tabKindLabel` per design §10 (reuse `kindTitle`, `kindMetaOfGvr` for gvr parsing, `toolKindMeta` for tools).
- [x] 3.2 `TabStrip` renders it in `tab-kind`; keep `truncate`; `title` and sr-only text unchanged.
- [x] 3.3 Report the `TabStrip.kind.test.tsx:113` Integrity-ack.

Checks: `just ui-check` (`tabKindLabel.test.ts` red → green), `just guard`.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/table/emptyGlyph.test.ts` (+ stub `emptyGlyph.ts`) | 44-1 | glyph is `""`, `displayCell` throws |
| `ui/src/lib/nav/kindTitle.test.ts` (+ stub `kindTitle.ts`) | 44-1 | stub throws |
| `ui/src/components/list/ListFrame.cs44.test.tsx` | 44-1 | no prefix, slots or bulk slot in `ListFrame` |
| `ui/src/components/FilterBar.placeholder.test.tsx` | 44-1 | `placeholder` / `hint` props ignored |
| `ui/src/lib/table/podWarnings.test.ts` (+ stub `podWarnings.ts`) | 44-2 | stub throws |
| `ui/src/components/PodsTable.cs44.test.tsx` | 44-2 | no `warnings` prop; no `bulk-slot` in PodsTable; two Actions headers with Logs + menu |
| `ui/src/lib/shell/tabKindLabel.test.ts` | 44-3 | `tabKindLabel` not exported |

Guards inside them (pass today, must stay green): default `list-*` ids, no Warning header without `warnings`, no Actions header when logs hidden and no menu, `cellText`/`NONE_TEXT` unchanged, `tabTitleParts` short names, FilterBar default placeholder.

Not covered by red tests (implementer-owned or reviewer-checked): ResourceTable adoption (the existing `ResourceTable*.test.tsx` suite staying green), `BulkBar` row height and notices placement (existing `BulkBar.test.tsx` + `BulkTables.test.tsx` stay green; the visual no-jump check is reviewer-owned against the mockup), Pods header wiring (implementer App test).

> Verification note: the red state was written but NOT executed by the planner (no test-run permission in the planning session). The implementer's first step is to run the seven files and confirm each fails for the stated reason before writing code; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it. Cases most worth a first look: the `PodsTable.cs44.test.tsx` one-Actions test depends on `MOCK_PODS[1]` rendering a `Logs for …` button and a `row-menu-trigger` (same setup as `PodsTable.cs40.test.tsx:165-181`); the `kindTitle` plural cases follow design §4 rules exactly.
