# cs-h5-findings — Tasks

> Routing: ONE slice, H5-1, Zone B, rust lane. **No Zone A slice** (design section 4). Branch `ai/cc/cs-h5-findings` carries the red tests.
> Design gate (#52): Opus self-approves, then writes `design-review.md`; the planner does not. Escalate after 2 CI failures. Never edit a READ-ONLY test.
> A needed pin update = BLOCKED, never self-ack. Findings, fixes and contracts: `design.md` section 1.

## Slice H5-0 (planner, DONE in these commits)
- `openspec/changes/cs-h5-findings/**` (this spec)
- `crates/k8x-helm/tests/helm_epoch_prune.rs`, `crates/k8x-helm/tests/helm_env_h5.rs`, `crates/k8x-core/tests/h5_kubeconfig_vacuous.rs` (new, red, see table)
- `crates/k8x-helm/src/session.rs`: **frozen stub** `forget_window` (no-op, returns 0) + working `tracked_windows`, only so the tests compile. The implementer replaces the stub body.

## Slice H5-1 — epoch pruning, separator-only KUBECONFIG, comments (Zone B, rust lane, ~60 min) — findings H5-1..H5-4
Allowed files:
- `crates/k8x-helm/src/session.rs` (H5-1: replace the `forget_window` stub, add the epoch floor; keep `tracked_windows`)
- `crates/k8x-helm/src/env.rs` (H5-2: `pin_default_kubeconfig`)
- `crates/k8x-helm/src/runner.rs` (H5-3: `cached_program` doc comment only)
- `crates/k8x-app/src/helm.rs` (H5-1 glue fn, H5-2 `kubeconfig_is_absolute`, H5-3 comment at ~884, H5-4 comment in `run_helm`)
- `crates/k8x-app/src/window.rs` (H5-1: one call in `release_window`'s `Destroyed` branch)
- NEW test files: none required. Never edit an existing test.

READ-ONLY tests (red until the slice lands, then must be green): `crates/k8x-helm/tests/helm_epoch_prune.rs`, `crates/k8x-helm/tests/helm_env_h5.rs`, `crates/k8x-core/tests/h5_kubeconfig_vacuous.rs`.
READ-ONLY guards that must STAY green: `crates/k8x-helm/tests/*` (esp. `helm_epoch.rs`, `helm_session.rs`, `helm_env_h4.rs`, `helm_env.rs`, `helm_program_h4.rs`),
`crates/k8x-core/tests/{wire_helm,h4_findings_guard,h4_pass2_guard,window_lifecycle_guard,window_f1_guard,window_start_recheck_guard,multidoc_lifecycle_guard}.rs`.
Not touched: `crates/k8x-app/src/lifecycle.rs` and `crates/k8x-app/src/lib.rs` (hook order is guard-pinned), `zones.toml`, `docs/*`, `.github/*`, `ui/**`, `bindings.ts`.

Do (rationale in `design.md` section 1):
1. H5-1 `session.rs`: store-wide `floor: u64` inside the existing `Store` (same lock, no second mutex). `epoch(label) = epochs.get(label).unwrap_or(floor)`; `close_window` increments from the current read value
   (`or_insert(floor)`), same critical section as the ticket drop (the H4-3 guard lint on the `close_window` body must stay green); `forget_window` drops the window's tickets (returns the count), removes the entry, raises `floor` past the removed value.
2. H5-1 `k8x-app`: a small pub fn in `helm.rs` calling `state.helm.forget_window(label)`; call it from `window::release_window` inside the existing `if matches!(kind, CloseKind::Destroyed)` block, next to `layout::forget_window`. Do not add a step to `on_window_closed`.
3. H5-2 `env.rs`: an entry is "set" only when `std::env::split_paths(v)` yields a non-empty path; otherwise the existing remove-and-inject branch applies. Update the doc comment. `kubeconfig_is_absolute`: a non-empty value with no non-empty path -> `false`; absent / empty stay `true`.
4. H5-3: reword the `cached_program` doc and the `helm.rs` comment to "removed (no longer a file)" — no behaviour change (OQ-1).
5. H5-4: one comment at `run_helm`'s `kubeconfig_is_absolute` check: backstop for `helm_preflight`.

Verify (worker): `cargo nextest run -p k8x-core -p k8x-helm --jobs 2` green; `cargo check -p k8x-app`; `just check`; `just guard`. `k8x-app` has no test targets.
Constraints: no `unwrap`/`expect`/`panic!`/`unsafe`/new dependency; no logging of ticket ids, kubeconfig values or child output; do not edit any test;
`just gen-types` must show no diff (no specta change) — otherwise STOP, BLOCKED.

## Constraints (all slices)
- Only the files listed; `zones.toml`, `docs/vi/*`, `docs/agent/*`, `.github/*`, `ui/src/lib/bindings.ts` untouched.

## Definition of Done
- [x] the three red test files green (see table); the listed guards still green
- [x] `just check` green + `cargo check -p k8x-app` + `just guard` OK
- [ ] G2 (Zone B: `security-reviewer`), at most one fix round
- [ ] PR from template with AI disclosure; no GUI evidence needed before the first demo (DECISIONS #32)

## Red status — planner pass (Sonnet), `--jobs 2`

| File | Tests | Red result (verified) |
|---|---|---|
| `crates/k8x-helm/tests/helm_epoch_prune.rs` (H5-1) | 9 | `cargo test -p k8x-helm --test helm_epoch_prune`: **4 passed / 5 failed**, each on the intended assertion: `forget_window_frees_the_epoch_entry` (2 != 1), `many_destroyed_windows_leave_no_entries_behind` (1000 != 0), `forget_window_drops_only_that_windows_tickets_and_counts_them` (0 != 2), `an_epoch_read_before_forget_window_never_equals_the_one_read_after` (0 == 0), `a_late_prepare_after_forget_is_detected_and_revocable` (0 == 0). The 4 green are characterization guards that must stay green |
| `crates/k8x-helm/tests/helm_env_h5.rs` (H5-2) | 7 | `cargo test -p k8x-helm --test helm_env_h5`: **4 passed / 3 failed**: `a_lone_separator_counts_as_unset_and_is_pinned`, `only_separators_count_as_unset_whatever_their_number`, `separator_only_and_empty_entries_together_are_replaced_by_one_default` (value stays `";"`, default not injected). The 4 green are guards |
| `crates/k8x-core/tests/h5_kubeconfig_vacuous.rs` (H5-2) | 5 `cargo test -p k8x-core --test h5_kubeconfig_vacuous`: **3 passed / 2 failed**: `a_separator_only_value_is_refused`, `the_key_match_stays_case_insensitive_for_separator_only` (function returns `true` vacuously). The 3 green are guards (absent/empty accepted, absolute around separators accepted, relative refused) |

All three files are rustfmt-clean.

## Open questions (planner)

1. **OQ-1 (H5-3): comment fix or mtime/len compare?** Recommended: **comment fix only.** A compare needs a stat in the glue and either a new `cached_program` signature (pinned by READ-ONLY `helm_program_h4.rs`) or a second check; the threat is local-only (same class as PATH poisoning, already accepted by the locate logic).
2. **OQ-2 (H5-2): hint for a refused separator-only `KUBECONFIG`.** Recommended: reuse `HELM_KUBECONFIG_RELATIVE_HINT`: it names the fix and needs no new string or wire value. It only appears when no default kubeconfig could be pinned.
3. **OQ-3 (H5-1): floor vs. alternatives.** Recommended: the store-wide `floor` (design H5-1): non-aliasing, one lock, no tombstones. Cost: a prepare in flight in another never-reloaded window may be revoked once when a different window is destroyed ("window reloaded — review again", fail closed). Capping the map is simpler but can alias for the evicted label; rejected. Label-keyed tombstones avoid the cross-window effect; the red tests allow either.
4. **OQ-4 (H5-1): label reuse.** `CloseKind::Destroyed` documents "label never reused", so aliasing after destroy would be benign (the ticket is unreachable). The tests still pin non-aliasing so the fix does not depend on that. Opus may drop that test pair if the cross-window cost is not worth it (then plain removal passes).
