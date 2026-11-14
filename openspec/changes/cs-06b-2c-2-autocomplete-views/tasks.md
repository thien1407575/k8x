# CS-06b-2c-2 — Tasks

> Gate (DECISIONS #28): before any code there must be `feature.md` + `ui-ux.md` (touches `ui/`) and `design-review.md` `VERDICT: APPROVED` matching the SHA. The planner does NOT write these files; `ai/oc/*` must not create/edit `design-review.md`.
> Branch: `ai/oc/cs-06b-2c-2-autocomplete-views` (base = the `[red]` commits on `ai/cc/cs-06b-2c-2-autocomplete-views`, planned on integration `cff0c61`). Autocomplete / named views are NOT in this change (→ `../cs-06b-2c-3-autocomplete-views/`).

## Allowed files (exact) — Zone C for every file

UI:
- `ui/src/lib/filter/parse.ts` — **only** the control/bidi check at the top of `parseFilter` (design D-1). `hasControlOrBidi`, `CONTROL_CHARS_MESSAGE`, `isValidNamespace` already exported at `[red]`; no other grammar change.
- `ui/src/lib/filter/route.ts` — **only** the obsolete "Deviation 5" doc comment in the header. No code change.
- `ui/src/lib/liveMulti.ts` — body of `bufferPending` (design D-3). Keep `MAX_PENDING_BATCHES`, the signature and every other export.
- `ui/src/lib/namespaces.ts` — bodies of `collectNamespaces`, `parseManualNamespace`, `toggleNamespace`, `withNamespaceScope`. Keep constants/types/signatures.
- `ui/src/lib/table/numeric.ts` — body of `isNumericColumnType`.
- `ui/src/components/NamespacePicker.tsx` — component per the DOM contract in design.md (no icon, no glyph, tokens only, text-only names).
- `ui/src/components/FilterBar.tsx` — Copy-as-kubectl no-fallback (D-2); replace its `text-[10px]` literals with tokens.
- `ui/src/components/PodsTable.tsx`, `ui/src/components/ResourceTable.tsx` — `text-right` on numeric `<th>`/`<td>` (D-5). Nothing else (no change to columns/resize/sort behaviour).
- `ui/src/index.css` — `@theme` type-scale tokens + line-heights, `body { font-size: var(--text-sm) }` (D-4). No colour/token change.
- `ui/src/components/palette/CheatSheet.tsx`, `ui/src/components/palette/CommandPalette.tsx`, `ui/src/components/shell/TabStrip.tsx` — replace `text-[10px]`/`text-[11px]` literals with `text-2xs`/`text-xs` only.
- `ui/src/App.tsx` — (a) replace its `text-[Npx]` literals; (b) picker wiring (design D-6): `collectNamespaces` from the live/merged rows + this cluster's activity pins, `selected`, `onApply` (1 name → `workbench.switchNamespace` as `menu`; 2..6 → `withNamespaceScope` → `canonicalFilter` → `handleApply`), render `NamespacePicker` in the titlebar's right cell after `ContextPicker`. No registry/handler change, no `selectContext`, no new request.
- `openspec/changes/cs-06b-2c-2-autocomplete-views/**` except `design.md`, `proposal.md`, `specs/**` and the Allowed/READ-ONLY/FORBIDDEN sections of this file (evidence, tick Steps/DoD).

Planner / design-gate scope (not the implementer): `openspec/changes/cs-06b-2c-2-autocomplete-views/{proposal,design,tasks}.md`, `specs/**`, `openspec/changes/cs-06b-2c-3-autocomplete-views/proposal.md`, `openspec/changes/cs-ui-q2-type-scale/proposal.md`, `docs/vi/TASKS.md`; `feature.md` + `ui-ux.md` (designer); `design-review.md` (Claude).

READ-ONLY (acceptance tests — do not edit/skip; test-integrity blocks):
- new: `ui/src/lib/filter/parse.control.test.ts`, `ui/src/lib/filter/kubectl.control.test.ts`, `ui/src/components/FilterBar.copy.test.tsx`, `ui/src/lib/liveMulti.pending.batches.test.ts`, `ui/src/lib/namespaces.test.ts`, `ui/src/components/NamespacePicker.test.tsx`, `ui/src/App.nspicker.test.tsx`, `ui/src/index.typescale.test.ts`, `ui/src/lib/table/numeric.test.ts`, `ui/src/components/PodsTable.numeric.test.tsx`, `ui/src/components/ResourceTable.numeric.test.tsx`
- old: every `ui/src/**/*.test.ts(x)`, every `crates/**/tests/**`, `ui/src/lib/mock-data.ts`, `ui/src/testing/**`

FORBIDDEN: **Zone A** (all of `zones.toml` `[zone_a]` — `docs/agent/**`, `.github/**`, `scripts/ci/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-app/capabilities/**`, `*redact*`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `zones.toml`); **every Zone B file** (`crates/**`, `Cargo.toml`, `Cargo.lock`, `ui/package.json`, `ui/pnpm-lock.yaml`) — no Rust, no IPC, no dependency; `ui/src/lib/bindings.ts` (never commit it even if it shows "modified" from CRLF), `ui/src/lib/api.ts`, `ui/src/lib/liveStore.ts`, `ui/src/lib/commands/**` (no new command id, no schema change), `ui/src/components/icons/**` (no new icon), `ui/src/lib/table/podColumns.ts` and `ui/src/lib/shell/**` (committed/unchanged), `ui/src/components/PodsUsageTable.tsx`, `ui/src/lib/filter/{sort,kubectl,columns,regex,apply}.ts`; editing the `[red]` stubs' signatures/constants; any new request (listing namespaces, discovery) for the picker; any agent path to switch context or pass a namespace list; `console.*`/logging of filter, route or namespace values; `dangerouslySetInnerHTML`; uncaught `throw` on production paths.

## Steps (each layer green on its own before the next)

- [x] 0. Planner: acceptance tests + stubs (red) — commits `[red]`. `BASE_REF=cff0c61 just guard` must show `zoneA=0`.
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. `parse.ts` (+ `route.ts` comment) → `pnpm -C ui exec vitest run src/lib/filter` (`parse.control` 9/9, `kubectl.control` 2/2 + every old filter test)
- [x] 3. `liveMulti.ts` → `pnpm -C ui exec vitest run src/lib/liveMulti` (`pending.batches` 5/5 + old)
- [x] 4. `namespaces.ts` + `numeric.ts` → `pnpm -C ui exec vitest run src/lib/namespaces src/lib/table` (`namespaces` 12/12, `numeric` 3/3)
- [x] 5. `index.css` + token replacement in the five components → `pnpm -C ui exec vitest run src/index` (`index.typescale` 6/6, `index.css.test` still green) + `src/components`
- [x] 6. `PodsTable.tsx` + `ResourceTable.tsx` → `src/components/PodsTable src/components/ResourceTable` (`PodsTable.numeric` 4/4, `ResourceTable.numeric` 1/1 + old)
- [x] 7. `FilterBar.tsx` (copy) + `NamespacePicker.tsx` → `src/components/FilterBar src/components/NamespacePicker` (`FilterBar.copy` 3/3, `NamespacePicker` 10/10 + old)
- [x] 8. `App.tsx` → `pnpm -C ui exec vitest run src/App` (`App.nspicker` 5/5 + every old App test green **unchanged**, incl. tab-order tests)
- [x] 9. `just ui-check` · `BASE_REF=cff0c61 just guard`
- [x] 10. Evidence EVD-cs-06b-2c-2-1…2 in `evidence/` (EVD-1 = `deferred (pre-demo)`, DECISIONS #32)
- [ ] 11. Claude review + **`security-reviewer` (required)** — result in the PR

## Verification

```
just ui-check                    # tsc + eslint + vitest
BASE_REF=cff0c61 just guard      # zone-guard (zoneA=0, zoneB=0) + test-integrity
pnpm -C ui dev                   # mock mode: titlebar picker, numeric columns, type scale
```
`just check` (Rust) is not required — this change must not touch Rust.

## State at the `[red]` commit (measured: `vitest run`; `tsc --noEmit` and `eslint src` clean)

| File | Tests | With the stubs |
|---|---|---|
| `lib/filter/parse.control.test.ts` | 9 | **red 3**; green 6 (predicate truth tables, message alias, length-cap-first, unicode, round-trip guards) |
| `lib/filter/kubectl.control.test.ts` | 2 | green 2 (guards: `toKubectl` already refuses) |
| `components/FilterBar.copy.test.tsx` | 3 | **red 2** (today a non-parsing applied text copies the broader scope-only command); green 1 guard |
| `lib/liveMulti.pending.batches.test.ts` | 5 | **red 3**; green 2 (constant, upsert-cap guard) |
| `lib/namespaces.test.ts` | 12 | **red 9**; green 3 (constants/`isValidNamespace`, empty input, `null` cases) |
| `components/NamespacePicker.test.tsx` | 10 | **red 10** |
| `App.nspicker.test.tsx` | 5 | **red 4**; green 1 (no command takes `namespaces`) |
| `index.typescale.test.ts` | 6 | **red 5**; green 1 (scan finds the sources) |
| `lib/table/numeric.test.ts` | 3 | **red 1**; green 2 |
| `components/PodsTable.numeric.test.tsx` | 4 | **red 3**; green 1 (other columns stay left) |
| `components/ResourceTable.numeric.test.tsx` | 1 | **red 1** |
| Old UI tests | 1268 | green, must stay green |

Total UI: **1328 (41 red, 1287 green)**. Rust unchanged. Reference implementation: none committed (cost); the tests were checked for achievability against the file list above.

## Constraints

- No new I/O, IPC, command or dependency; `bindings.ts` unchanged.
- The picker's list is cache-only (≤ 200 names); selection ≤ 6; manual name ≤ 63 chars DNS-1123 (length checked first); fixed error texts, never echoing input.
- Filter reaches the route only through `toRouteQuery(ast)` (never `appliedText`); `parseFilter` input ≤ 8192 chars, control/bidi → fixed message.
- `MAX_PENDING_BATCHES` = 10 000; `rows` keeps counting upserts.
- Rendering is text-only; colours via tokens (eslint C1); no icon/glyph (DECISIONS #36).

## Definition of Done

- [x] All acceptance tests green **without editing tests**; old tests still green
- [x] `just ui-check` + `BASE_REF=cff0c61 just guard` green (zoneA = 0, zoneB = 0, test-integrity OK, 0 manifests changed)
- [x] No new dependency; no file outside the list; `bindings.ts` unchanged
- [x] Evidence EVD-cs-06b-2c-2-2 (real logs); EVD-1 `deferred (pre-demo)`
- [ ] Claude + `security-reviewer` APPROVE — result in the PR; PR template (AI disclosure)
