# cs-p1-hardening — Tasks

> Routing: **hp-b (Zone B)** → OpenCode/Qwen on `ai/oc/cs-p1-hardening-b`, branched from `ai/cc/cs-p1-hardening` (this
> branch carries the red tests); Claude Opus `security-reviewer` before merge. **hp-c (Zone C)** → OpenCode/Qwen on
> `ai/oc/cs-p1-hardening-c`, same base; Claude Sonnet review. The slices are independent and touch disjoint files; run
> hp-b first (one heavy code worker at a time). **No slice starts before the design gate is APPROVED** (DECISIONS #28).
> Interfaces and pinned strings in `design.md` are FROZEN. Planner-owned tests are READ-ONLY. Escalate after 2 CI
> failures. No new dependencies. A1 is dropped (already pinned by `packaging.rs::no_updater_and_no_signing_config`).

## Before any code
- [ ] Design gate: designer (OpenCode, docs only) writes `feature.md` for the whole change (B1-B4, C1-C4: before/after
      behaviour, the exact error strings, the B4 false-positive note, out of scope) and `ui-ux.md` limited to C2 ("no
      visible change") and C3 (exact message text, where it appears: FilterBar error line). Claude writes
      `design-review.md` (`VERDICT: APPROVED` + `Reviewed-Commit`).

## Slice hp-b (Zone B) — Allowed files
- `crates/k8x-kube/src/mutation.rs` — `mutation_body` scale/restart bodies + the `//! - scale:` / `//! - restart:` doc lines (B1).
- `crates/k8x-kube/src/manifest.rs` — `parse_manifest_text` post-parse integer-overflow walk + a private helper (B4).
- `crates/k8x-app/src/settings.rs` — `SettingsState` (`write_lock` type, `from_env`), `config_set`, `config_reset`, header doc (B2).
- `ui/src/lib/logs/search.hardening.test.ts` — ONLY the one `it` named in design D-B3 (B3; Zone C path, `integrity-ack`).
- `openspec/changes/cs-p1-hardening/evidence/EVD-cs-p1-hardening-*.txt` — new.
- Read-only (planner, red): `crates/k8x-kube/tests/mutation.rs`, `crates/k8x-kube/tests/manifest_yaml_overflow.rs`,
  `crates/k8x-core/tests/app_settings_pin.rs`, `crates/k8x-kube/tests/manifest_yaml.rs`.
- `ui/src/lib/bindings.ts` — must NOT change (never commit CR-only noise).

## Slice hp-b — Verification
- `cargo nextest run --no-fail-fast -p k8x-kube --test mutation --test manifest_yaml_overflow --test manifest_yaml`
- `cargo nextest run -p k8x-core --test app_settings_pin`
- `cd ui && pnpm exec vitest run src/lib/logs/search.hardening.test.ts` (run it 3x, once under CPU load, e.g. with the
  rest of `pnpm exec vitest run` in parallel — must be green every time)
- `just it "-E 'test(e2e_kind_mutation)'"` (kind; includes the new uid e2e; paste the output as EVD-2)
- `just check && just ui-check && BASE_REF=ai/cc/p1-integration just guard`
- B2 behaviour (no test target): `just check` + the source pin + Opus review of the diff — see design D-B2.
- Red now (must turn green): `mutation::scale_merge_patches_the_scale_subresource`,
  `mutation::scale_to_zero_is_allowed_and_reads_current_replicas`,
  `mutation::restart_strategic_merge_patches_the_template_annotation`,
  `manifest_yaml_overflow::integers_beyond_i64_u64_are_rejected_with_a_static_message`,
  `app_settings_pin::from_env_marks_the_lazy_cell_resolved`,
  `app_settings_pin::write_guard_is_owned_and_moved_into_the_blocking_closure`;
  kind-only: `mutation::e2e_kind_mutation_scale_and_restart_uid_precondition`.
- Green guards that must stay green: `manifest_yaml_overflow::{integers_that_fit_are_preserved_exactly,ordinary_floats_still_parse}`,
  all of `mutation`, `manifest_yaml`, `manifest`.

## Slice hp-b — Constraints
- No `unwrap()`/`expect()`/`panic!`/`unsafe` in production paths; no new dependency or feature flag.
- No logging of bodies/uids/tokens; error strings static (B4 reuses the existing "number out of range" text).
- B4 walk is linear and adds no unbounded recursion; B1 uses `json!`, never string concatenation.
- STOP + escalate if the kind e2e shows the scale subresource ignores `metadata.uid` (design D-B1).
- PR needs label `integrity-ack` (planner-amended assertions in `mutation.rs`; the B3 test rewrite; the B4 `manifest_yaml.rs` fixture `1e21` → `1e15` (spec-owner ruling, design.md end)) and says why.

## Slice hp-c (Zone C) — Allowed files
- `ui/src/lib/filter/parse.ts` — `CONTROL_CHARS_MESSAGE` value + doc comment (C3).
- `ui/src/lib/filter/route.ts` — independent `ROUTE_CONTROL_CHARS_MESSAGE` literal, drop the import, doc comment (C3).
- `ui/src/App.tsx` — C2 render guard; C4 `slice(0, MAX_LABEL_SCAN_ROWS)` + import (only these two spots).
- `ui/src/lib/views.ts` — `parseColumns` `Object.create(null)` (C4).
- `ui/src/App.shellkey.test.tsx` — new (C1).
- `ui/src/App.mutation.guard.test.tsx` — new (C2).
- `openspec/changes/cs-p1-hardening/evidence/EVD-cs-p1-hardening-*.txt` — new.
- Read-only: `ui/src/lib/filter/parse.control.test.ts`, `route.control.test.ts`, `ui/src/App.mutation.test.tsx`,
  `ui/src/lib/views.test.ts`, `ui/src/lib/filter/autocomplete.test.ts`.

## Slice hp-c — Verification
- `cd ui && pnpm exec vitest run src/lib/filter src/lib/views.test.ts src/App.shellkey.test.tsx src/App.mutation.guard.test.tsx src/App.mutation.test.tsx src/App.suggest.test.tsx`
- `just ui-check && BASE_REF=ai/cc/p1-integration just guard`
- Red now (must turn green): `parse.control.test.ts` > "typed filters say `filter`, the route codec keeps `route` (C3)".
- C1/C2/C4 have no red state by nature (missing tests / refactor / one-render gap); C1 and C2 tests are written by the
  implementer, must pass, and must not require production edits beyond D-C2.

## Slice hp-c — Constraints
- No `eslint-disable`, no `.skip`; no new dependency; no style injection; message strings exactly as in design D-C3.
- Do not edit any planner-owned test (all read-only above). The planner's `parse.control.test.ts` amendment is already
  in the base branch, so the PR diff should not contain it.

## Definition of Done (per slice)
- [ ] Acceptance tests green; `just check` (hp-b) / `just ui-check` (hp-c) + `BASE_REF=ai/cc/p1-integration just guard` green
- [ ] No new `unsafe` / dependencies; `bindings.ts` unchanged
- [ ] hp-b: Opus security review file `security-review-zone-b.md`; hp-c: Sonnet review `security-review-zone-c.md`
- [ ] PR from template (`.github/pull_request_template.md`): AI disclosure + Zone + checklist + Evidence (text, DECISIONS #32)
- [ ] Commits: Conventional Commits + trailer `AI-Assisted: opencode/<model>`
