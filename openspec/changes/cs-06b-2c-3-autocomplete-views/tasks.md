# CS-06b-2c-3 — Tasks

> Gate (DECISIONS #28): before any code there must be `feature.md` + `ui-ux.md` (touches `ui/`) and `design-review.md` `VERDICT: APPROVED` matching the SHA. The planner does NOT write these files; `ai/oc/*` must not create/edit `design-review.md`.
> Branch: `ai/oc/cs-06b-2c-3-autocomplete-views` (base = the `[red]` commits on `ai/cc/cs-06b-2c-3-autocomplete-views`, planned on integration `5d07217`). Design: `design.md` (rulings D-1..D-5 are binding).

## Allowed files (exact) — Zone C for every file

UI:
- `ui/src/lib/filter/autocomplete.ts` — **bodies only** of `collectLabelSuggestions`, `suggest` (constants, types, `SUGGEST_FLAGS`, `applySuggestion` and every signature frozen; remove the `void …` stub lines).
- `ui/src/lib/views.ts` — **bodies only** of `serializeColumns`, `parseColumns`, `makeView`, `readView` (constants/messages/types frozen; remove the `void …` stub lines).
- `ui/src/components/FilterBar.tsx` — autocomplete UI per D-2 (combobox/listbox, keys, `getSuggestionSources`). Keep every existing test id, key contract and the Copy-as-kubectl behaviour. Tokens only (no `text-[Npx]`), text nodes only, no icon/glyph.
- `ui/src/components/NamespacePicker.tsx` — seeded `checked` re-validation (D-4). Nothing else.
- `ui/src/App.tsx` — (a) pass `getSuggestionSources` to the Pods `FilterBar` (D-3); (b) the `workbench.switchNamespace` handler gate (D-4, fixed message `invalid namespace`, `"*"` stays valid). No registry/descriptor change, no new command, no `selectContext`, no new request.
- `openspec/changes/cs-06b-2c-3-autocomplete-views/**` except `design.md`, `proposal.md`, `specs/**` and the Allowed/READ-ONLY/FORBIDDEN sections of this file (evidence, tick Steps/DoD).

Planner / design-gate scope (not the implementer): `openspec/changes/cs-06b-2c-3-autocomplete-views/{proposal,design,tasks}.md`, `specs/**`, `docs/vi/TASKS.md`; `feature.md` + `ui-ux.md` (designer); `design-review.md` (Claude).

READ-ONLY (acceptance tests — do not edit/skip; test-integrity blocks):
- new: `ui/src/lib/filter/autocomplete.test.ts`, `ui/src/lib/views.test.ts`, `ui/src/components/FilterBar.suggest.test.tsx`, `ui/src/components/NamespacePicker.seed.test.tsx`, `ui/src/App.suggest.test.tsx`
- old: every `ui/src/**/*.test.ts(x)`, every `crates/**/tests/**`, `ui/src/lib/mock-data.ts`, `ui/src/testing/**`

FORBIDDEN: **Zone A** (all of `zones.toml` `[zone_a]` — `docs/agent/**`, `.github/**`, `scripts/ci/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-app/capabilities/**`, `*redact*`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `zones.toml`); **every Zone B file** (`crates/**`, `Cargo.toml`, `Cargo.lock`, `ui/package.json`, `ui/pnpm-lock.yaml`) — no Rust, no IPC, no dependency; `ui/src/lib/bindings.ts` (never commit it even if it shows "modified" from CRLF), `ui/src/lib/api.ts`, `ui/src/lib/liveStore.ts`, `ui/src/lib/commands/**` (no new command id, no schema change), `ui/src/lib/filter/parse.ts` (the stub commit already exports `isValidLabelKey` / `isValidLabelValue`; no grammar change), `ui/src/lib/namespaces.ts`, `ui/src/lib/table/**`, `ui/src/components/icons/**`, `ui/src/index.css`; editing the `[red]` stubs' signatures/constants/messages; any new request (listing namespaces/labels) for autocomplete; any agent path to switch context or pass a namespace list; persistence of views (CS-07, Zone A) and any UI for views; `console.*`/logging of filter, namespace, label or view values; `dangerouslySetInnerHTML`; uncaught `throw` on production paths; rewording `CONTROL_CHARS_MESSAGE` (pinned by a merged test).

## Steps (each layer green on its own before the next)

- [x] 0. Planner: acceptance tests + stubs (red) — commits `[red]`. `BASE_REF=5d07217 just guard` must show `zoneA=0`.
- [x] 1. Design gate: `feature.md` + `ui-ux.md` -> Claude `design-review.md` APPROVED
- [x] 2. `autocomplete.ts` -> `pnpm -C ui exec vitest run src/lib/filter/autocomplete` (14/14)
- [x] 3. `views.ts` -> `pnpm -C ui exec vitest run src/lib/views` (9/9)
- [x] 4. `NamespacePicker.tsx` -> `pnpm -C ui exec vitest run src/components/NamespacePicker` (`seed` 3/3 + old)
- [ ] 5. `FilterBar.tsx` -> `pnpm -C ui exec vitest run src/components/FilterBar` (`suggest` 10/10 + every old FilterBar test **unchanged**)
- [x] 6. `App.tsx` -> `pnpm -C ui exec vitest run src/App` (`App.suggest` 5/5 + every old App test green **unchanged**, incl. tab-order and Esc tests)
- [ ] 7. `just ui-check` · `BASE_REF=5d07217 just guard`
- [x] 8. Evidence EVD-cs-06b-2c-3-1…2 in `evidence/` (EVD-1 = `deferred (pre-demo)`, DECISIONS #32)
- [ ] 9. Claude review + **`security-reviewer` (required)** — result in the PR

## Definition of Done

- All 41 new tests green, every old test green and unedited; `tsc`, `eslint` clean; `just ui-check` green.
- `zoneA=0`, `zoneB=0`, test-integrity pass; `bindings.ts` not in the diff.
- No new request on typing (App test), no new dependency, no new registry command, no `console.*`.
- `design-review.md` APPROVED and `security-review.md` present; evidence files per the plan.

## Verification

```
just ui-check                    # tsc + eslint + vitest
BASE_REF=5d07217 just guard      # zone-guard (zoneA=0, zoneB=0) + test-integrity
pnpm -C ui dev                   # mock mode: type `-n `, `--sh`, `sta`, Tab/Arrows/Esc
```
`just check` (Rust) is not required — this change must not touch Rust.

## State at the `[red]` commit (measured: `vitest run`; `tsc --noEmit` and `eslint` clean)

| File | Tests | With the stubs |
|---|---|---|
| `lib/filter/autocomplete.test.ts` | 14 | **red 11**; green 3 (guards: no suggestion for oversize/control input, labels disabled, complex fragments) |
| `lib/views.test.ts` | 9 | **red 9** |
| `components/FilterBar.suggest.test.tsx` | 10 | **red 7**; green 3 (guards: no prop = plain textbox, Tab closed, Enter applies typed text) |
| `components/NamespacePicker.seed.test.tsx` | 3 | **red 3** |
| `App.suggest.test.tsx` | 5 | **red 3**; green 2 (guards: no label keys while labels are off, valid names/`*` still accepted) |
| **Total** | **41** | **33 red / 8 guards** |
