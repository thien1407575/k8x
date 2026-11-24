# CS-35 design: resource list UX (technical)

Status: slices planned. Product design is APPROVED (`ui-ux.md`, `design-review.md`, mockup reference only). This file freezes interfaces, zones and the threat model. Conflicts: DECISIONS.md wins.

## 0. Existing code audit (grep, 2026-11-23)

| Need | Exists | Consequence |
|---|---|---|
| S4 many namespaces | `resource_list_table` takes ONE namespace or all (`commands.rs`); `ui/src/lib/liveMulti.ts` already fans out per namespace (max 6); `namespaces.ts` | Fan-out in UI = Zone C. No new backend. |
| S5 live generic kinds | only `resource_watch_pods` (`watch.rs`, `k8x-kube/src/watch.rs`) | 35-5a: UI poll + stale (C). 35-5b: generic watch command (new backend, Zone B). 5b is optional after 5a. |
| S6 row menu RBAC | `resource_mutation_access` (delete/scale/restart), `workload_ops_access` (cordon etc.) in `mutation.rs`/`workload.rs`; UI `mutationAccess()` | Reuse, cache in UI. Zone C. No new command. |
| S9 pod Warning column | `resource_list_table` accepts any GVR + fieldSelector; Events are a kind | listTable on `v1/events` filtered client-side. Zone C. |
| S8 bulk | `prepareMutation`/`executeMutation` (`ui/src/lib/mutation/mutation.ts`), per-object `MutationDialog` + `workloadOps` UI for cordon/restart | Reuse, sequential. No batch IPC, no policy change. Zone C. |
| Settings | `SettingKey::TableDensity` in `crates/k8x-config/src/settings.rs`; `SettingsPanel.tsx` | 4 new keys = Zone A (`settings.rs`), then C. |

Only 35-5b is new backend work. Zone A: only 35-7a.

## 1. Frozen interfaces, S1 (35-1)

`ui/src/lib/table/rowId.ts`: `stableRowKey(row): string` (uid, else `ns/name`), `rowDomId(prefix, key): string` (`_` + hex escape of non `[A-Za-z0-9]`). Replaces index ids `resource-row-<i>` (P13).
`ui/src/lib/table/listState.ts`: `ListState`, `deriveListState(input)`, `listStateMessage(state)` (precedence loading > forbidden > error > empty > filteredEmpty > ready; copy <= 200 chars; forbidden shows no Retry, P18).
`ui/src/components/list/ListFrame.tsx` (new, optional in 35-1): props `{ title, count, namespaces, onNamespaces, filter, onFilter, toolbar?, state: ListState, children }`. Header count, skeleton shaped like the table, roles `grid/row/gridcell`, `aria-rowcount`.

## 2. Frozen interfaces, S2 (35-2)

`statusTone.ts`: `type Tone = "ok"|"warn"|"err"|"info"|"neutral"`; `toneOfStatus(word|null)`, `toneOfReady("x/y"|null)`, `TONE_RANK`. Tone never alone: the cell renders icon + text + colour (checklist: not colour only).
`age.ts`: `formatAgeShort(secs|null|undefined)`, `formatAgeFromIso(iso, nowMs)`: max two units (`42s 14m 4h12m 3d4h 2y40d`), em dash for unknown.
`sortCycle.ts`: `HeaderSort`, `nextSort(cur,col,type,cycle)`, `ariaSortOf`, `sortTableRows(rows, sort)`. Client header sort, stable, tie-break namespace then name. `sortResourceRows` (view.ts, `--sort-by`) is untouched.
Wiring in `ResourceTable.tsx` and `PodsTable.tsx` (re-point `statusTone`/`formatAge`).

## 3. Frozen interfaces, S7/S8

`multiSelect.ts` (35-7b): immutable `Set<string>` helpers `toggleKey`, `selectRange`, `toggleAllVisible`, `applyFilterToSelection(sel, visible, "unselect"|"keep")`, `pruneToExisting`.
`ui/src/lib/mutation/bulk.ts` (35-8): `bulkKindsFor(targets)` (delete: all namespaced; restart: all apps/v1 deployments|statefulsets|daemonsets; cordon: all nodes; never scale, never forceDelete), `bulkPhrase(kind,count,threshold,isProd)`, `runBulk({clusterId,kind,items,ops,onProgress,signal})`. `ops` = `{prepare: prepareMutation, execute: executeMutation}` injected, so tests use fakes.
Rules: strictly sequential, ONE live ticket at a time (limits: TTL 120 s, 4 per window, 16 per process); every item goes through the same `prepare` (server dry-run, SSAR, uid precondition) and `execute` as a single delete; per-item failure recorded, run continues; abort marks the rest `skipped`. Cordon maps to the existing workload-ops action used by the single-node menu (implementer greps `ui/src` for it; if cordon is not a `MutationAction` in `mutation.ts`, route through the existing `workloadOps` helper, same injected `ops` shape, and add nothing to IPC).
Typed phrase (DECISIONS #40, ui-ux §7): delete only; required when `count > table.confirmTypeThreshold` or the context is production; the phrase is the decimal count. Threshold 0 = off for the count trigger (maintainer ruling M1, 2026-11-24; the normal confirm dialog still applies). The existing `confirm.typedDelete=false` option does not waive the bulk phrase when it is required by threshold/prod (the option skips only the single-object word; bulk >10 is a different gate). Restart/cordon: no phrase.

## 4. Settings wire (35-7a, Zone A) frozen

Keys appended to `SettingKey::ALL` at indices 9..12, in this order:

| File key | Wire field | Type, default, range |
|---|---|---|
| `table.sortCycle` | `tableSortCycle` | `"threeState"`(default) or `"twoState"` |
| `table.confirmTypeThreshold` | `tableConfirmTypeThreshold` | integer, default 10, `0` or `5..=50` |
| `table.hiddenRowsOnFilter` | `tableHiddenRowsOnFilter` | `"unselect"`(default) or `"keep"` |
| `table.rowMenuHover` | `tableRowMenuHover` | `"hover"`(default) or `"always"` |

Invalid file value: default + `invalidValue` warning, value not echoed. Duplicate key: Corrupt. Patch values out of range rejected. `bindings.ts` is regenerated by `just gen-types` inside 35-7a (generated, not hand-edited). Acceptance: `crates/k8x-config/tests/cs35_table_settings.rs`, plus updated `settings.rs` and `k8x-core/tests/wire_settings.rs`.

## 5. Zones and implementers

| Slice | Zone | Implementer |
|---|---|---|
| 35-1, 35-2, 35-3, 35-4, 35-5a, 35-6, 35-7b, 35-8, 35-9 | C | OpenCode / cheap model; Sonnet fallback |
| 35-5b generic watch | B | Sonnet (cheap model only with Sonnet review) |
| 35-7a settings keys | A | Opus writes, security-reviewer on Fable 5.2 (DECISIONS #41) |

## 6. Mini threat model

35-7a (A): untrusted input = settings file and patch IPC. Threats: out-of-range threshold making bulk delete unconfirmed (clamp 0 or 5..=50; invalid -> default 10); file value echoed in a warning (never echo); key injection through duplicate/unknown keys (closed enum, Corrupt). Bulk safety depends on `table.confirmTypeThreshold`: default 10 on any invalid input.
35-5b (B): a generic watch must be bound to the window's context (DECISIONS #34), take a GVR the discovery already proved, cap concurrent watches per window, cap event rate, never log object bodies, Secrets: never watch `secrets` payload (columns only, as the table path). 
Bulk (C): no new authority; blast radius = N single deletes each server-checked; the UI cannot bypass `prepare`. Secret values never in lists (non-goal).

## 7. Conflicts and notes

- DECISIONS #40 (typed `delete`) is untouched for single delete. Bulk phrase is the count; recorded here as a refinement, no new decision needed (maintainer approved design-review).
- #34: lists use the window context only; no context picker.
- Superseded tests: see `tasks.md` "Superseded".
- vitest could not be run in the planner worktree (no `ui/node_modules`); red state of the UI tests is by construction (stubs throw). Implementers run `just ui-check`.

## Spec-owner rulings (Opus, 2026-11-23, planner questions 1-5)

1. Cordon/Uncordon already exist as mutation actions (`ui/src/lib/mutation/mutation.ts`, CS-22, Confirm-only). 35-8 reuses them per node; no new IPC.
2. Typed confirmation: single-object delete keeps DECISIONS #40 unchanged (fixed word `delete`, controlled by `confirm.typedDelete`). Bulk delete above `table.confirmTypeThreshold` (default 10, can be off) types the item count; `confirm.typedDelete=false` does not lower the bulk count gate. The "cluster tagged prod" trigger CONFLICTS with #40(1) ("no special handling for prod-like contexts") and is ON HOLD until the maintainer rules; implement threshold only.
3. Ship 35-5a (poll + stale) first; 35-5b generic watch is deferred until the poll is measured as too slow.
4. 35-7a may regenerate `ui/src/lib/bindings.ts` with `just gen-types` (generated file) inside the Zone A slice.
5. The implementer lists every superseded Pods/ResourceTable test by name in the PR; removing a test still needs a spec-owner ruling commit.
6. Vitest red status was not observed (no `ui/node_modules` in the worktree); the first implementer run must show each new test failing for the stated reason before writing code.
