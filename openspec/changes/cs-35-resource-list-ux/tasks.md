# CS-35 tasks

Rules: only touch files listed for your slice; do not edit acceptance tests (red commits) except where "Superseded" says; no new dependency; no `unwrap`/`unsafe`; never edit `docs/vi/TASKS.md`; `bindings.ts` only via `just gen-types` (35-7a). Order: 35-1 and 35-2 first (parallel, disjoint files), then others. Checks: `just ui-check` (UI), `just check` (Rust), `just it <name>` (35-5b), `just guard`.

## Slice table

| Id | Zone | Allowed files (create/edit) | Depends | Acceptance |
|---|---|---|---|---|
| 35-1 Frame, states, row ids | C | `ui/src/lib/table/rowId.ts`, `listState.ts`, `ui/src/components/list/ListFrame.tsx` (+ its test), `ui/src/components/ResourceTable.tsx`, `ui/src/lib/ipcErrorCopy.ts` (403 copy only), `ui/src/App.tsx` (wire frame/state only) | none | `rowId.test.ts`, `listState.test.ts`; no index-based `resource-row-<i>`; 403 has no Retry |
| 35-2 Tone, age, sort | C | `ui/src/lib/table/statusTone.ts`, `age.ts`, `sortCycle.ts`, `ui/src/components/ResourceTable.tsx`, `ui/src/components/PodsTable.tsx` (re-point tone/age only) | none (touches ResourceTable after 35-1 merges, or rebase) | `statusTone.test.ts`, `age.test.ts`, `sortCycle.test.ts`; Deployment 0/3 renders err tone with icon+text; `aria-sort` on headers |
| 35-3 Columns | C | `ui/src/lib/table/columns*.ts` (new), `ResourceTable.tsx`, column-menu component (new), UI-state storage module under `ui/src/lib/layout/` | 35-1, 35-2 | per-kind column persistence test (implementer writes against ui-ux §3, then red-first) |
| 35-4 Namespace multi-select | C | `ui/src/lib/liveMulti.ts` (extend only), `ui/src/lib/namespaces.ts`, `ListFrame.tsx`, `ResourceTable.tsx`, App wiring | 35-1 | selecting 2+ namespaces lists both (fan-out in UI, max 6); no backend |
| 35-5a Poll + stale | C | `ui/src/lib/live/poll.ts` (new), `ResourceTable.tsx`, `ListFrame.tsx` | 35-1 | generic list refreshes on interval, stale banner on failure |
| 35-5b Generic watch | B | `crates/k8x-app/src/watch.rs`, `commands.rs` (register), `crates/k8x-kube/src/watch.rs`, new tests in `crates/k8x-kube/tests/`, `ui/src/lib/api.ts` (adapter), `ui/src/lib/bindings.ts` via `just gen-types` | 35-5a; OPTIONAL | `just check`, `just it watch`; window-bound; cap per window; no bodies logged |
| 35-6 Row menu | C | `ui/src/components/list/RowMenu.tsx` (new), `ResourceTable.tsx`, `ui/src/lib/mutation/rowAccess.ts` (cache of `mutationAccess`/workload access per verb,resource,ns) | 35-1 | disabled-with-reason from RBAC; no new IPC |
| 35-7a Table settings | A | `crates/k8x-config/src/settings.rs`, `ui/src/lib/bindings.ts` (generated) | none | `cargo nextest run -p k8x-config` all green incl. `cs35_table_settings`, `settings`; `cargo nextest run -p k8x-core --test wire_settings`; security-reviewer (Fable 5.2) |
| 35-7b Settings UI + selection model | C | `ui/src/lib/table/multiSelect.ts`, `ui/src/components/settings/SettingsPanel.tsx` (Table group), `ui/src/lib/settings/*` (typed accessors) | 35-7a | `multiSelect.test.ts`; panel shows 4 controls |
| 35-8 Bulk | C | `ui/src/lib/mutation/bulk.ts`, `ui/src/components/list/BulkBar.tsx` (+ confirm dialog, new), `ResourceTable.tsx`, `PodsTable.tsx` (checkbox column only) | 35-1, 35-6, 35-7b | `bulk.test.ts`; red tests for BulkBar the implementer adds first; typed phrase per design §3 |
| 35-9 Kind extras | C | `ui/src/lib/table/extras*.ts` (new), `ResourceTable.tsx`, `PodsTable.tsx` | 35-2, 35-4 | Warning column via listTable on `v1/events`; Events default sort; Node bars; Job/CronJob columns |

## Red tests committed

- Zone A: `crates/k8x-config/tests/cs35_table_settings.rs` (new), `settings.rs` (extended), `crates/k8x-core/tests/wire_settings.rs` (+4 fields).
- Zone C: `ui/src/lib/table/{statusTone,age,sortCycle,rowId,listState,multiSelect}.test.ts` and `ui/src/lib/mutation/bulk.test.ts`, each against a throwing stub next to it.

## Red status - planner pass 2

Vitest was NOT run by the planner; Opus must run each file and confirm it fails for the stated reason before implementation.

| Slice | New test file | Stub (throws "cs-35: not implemented") | Fails on |
|---|---|---|---|
| 35-4 | `ui/src/components/ResourceTable.namespaces.test.tsx` | none (existing components) | `-n a,b` today issues ONE all-namespaces request; no per-namespace fan-out, no chips in ResourceTable |
| 35-5a | `ui/src/lib/live/poll.test.ts` | `ui/src/lib/live/poll.ts` (`startPoll`) | stub throws |
| 35-5a | `ui/src/components/ResourceTable.stale.test.tsx` | none | no 10 s poll, no `list-stale` banner (`role=status`, text "Stale" + "Last updated") |
| 35-6 | `ui/src/lib/mutation/rowAccess.test.ts` | `ui/src/lib/mutation/rowAccess.ts` (`createRowAccess`) | stub throws |
| 35-6 | `ui/src/components/list/RowMenu.test.tsx` | `ui/src/components/list/RowMenu.tsx` | stub throws |

Interface choices frozen by these tests (implementers must not change them without a spec-owner ruling): `startPoll({fetch,onStatus,intervalMs?,now?,startedOkMs?})`; `createRowAccess(fetchers?)` returning `{get(clusterId,verb,target), clear()}` keyed by cluster, verb, GVR, namespace (not name); `RowMenu` props `{clusterId,target,access,onAction,onClose}` with testids `row-menu-<action>` / `row-menu-reason-<action>`; stale banner testid `list-stale`; namespaces list via filter scope `-n a,b` plus `list-namespaces` chips.

## Superseded (implementer updates, comment "Superseded by CS-35")

- Tests asserting `formatAge` output or `resource-row-<i>` ids in `PodsTable*.test.tsx` and `ResourceTable*.test.tsx` (35-1, 35-2).
- `ResourceTable.usage.test.tsx` (CS-29) assertion that server-column headers have no sort button (35-2; ruled 2026-11-23 headless tick, provisional).
- Count assertions on settings keys elsewhere if gen-types changes them (35-7a).

## Definition of Done

Per slice: acceptance tests green; `just check` (Rust slices) or `just ui-check` (UI); `just guard`; allowed files only; evidence deferred until first demo (DECISIONS #32); Zone A/B: security-reviewer verdict recorded; PR description with AI disclosure. Slice is not done if a stub still throws.

## G2 rulings (Opus, 2026-11-24)

- R-G2-35-1: ListFrame wiring is deferred to follow-up **CS-35c** (`ListFrame` + `deriveListState` adoption in
  ResourceTable/PodsTable). Reason: ListFrame's fixed testids/texts collide with pinned ResourceTable.test.tsx ids
  (`resource-loading|empty|no-match|error|retry|title|count`); adopting it needs ListFrame and those tests changed together
  under an integrity-ack. List states, 403-without-Retry and row ids already ship through ResourceTable (35-1 acceptance met
  by behaviour, not by the ListFrame module). ListFrame stays as an unused module until CS-35c.
- R-G2-35-2: 35-9 "Warning column via listTable on v1/events" on the Pods table is deferred to **CS-35c**
  (needs an extra events list joined to pods, not wiring). Delivered in 35-9: Warning tone on the Events table, Events default
  sort, Node CPU/MEM bars, Job/CronJob default columns.
- G2 M1 (35-7a L1/L2 Zone A), M2 (App-level fan-out/poll smoke tests), M3 (bulk dialog focus trap), L1 (inert isProduction
  trigger, ruling 2 ON HOLD), L3 (bulk result cap), N1 (clear typed phrase) -> CS-H2 follow-ups.
