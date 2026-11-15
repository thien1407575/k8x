# cs-za-guard — Tasks

> Routing (DECISIONS #41):
> - Zone A, implemented by **Claude Opus** (planner + implementer for this guard-only change).
> - Branch `ai/cc/cs-za-guard` (from `ai/cc/p1-integration`).
> - Security review by **Claude Fable 5.2** before merge.
> - Acceptance tests are READ-ONLY after `[red]`. No new dependencies, actions or tool versions.

## Before any code
- [x] Design gate: `design-review.md` (`VERDICT: APPROVED`, `Reviewed-Commit` = the last commit touching
      `feature.md`). The spec owner pre-approved this guard-only change.

## Allowed files
- `scripts/ci/zone-guard.sh` — `--no-renames`, `core.quotePath=false`, lower-cased path/glob matching (design §2.1).
- `scripts/ci/test-integrity.sh` — `--no-renames` + `core.quotePath=false` on every `git diff`; lower-cased path in
  the D and AM `case` blocks only (design §2.1).
- `zones.toml`, `.github/CODEOWNERS` — the 6 entries of design §2.2. Nothing else.
- `crates/k8x-kube/src/kubeconfig/overlay.rs` — drive-letter-only `%LOCALAPPDATA%` in `base_candidates` + a private
  helper (design §2.4).
- `crates/k8x-config/src/jsonc.rs` — doc example escape; `into_string()` → `as_str()` (design §2.5).
- `docs/agent/03-security.md` — zones table, Data handling (settings + overlay), Packaging line, guard sentence
  (design §2.5).
- `openspec/changes/cs-za-guard/**`.
- Acceptance tests (planner, `[red]` commit; READ-ONLY afterwards): `crates/k8x-core/tests/guard_scripts.rs` (new),
  `crates/k8x-core/tests/packaging.rs` (section `cs-za-guard`, appended only),
  `crates/k8x-kube/tests/overlay.rs` (`zag_base_dir_windows_accepts_only_drive_letter_local_app_data`, added only).

## Implementation
- [x] g-1 Guard scripts (N0).
- [x] g-2 zones.toml + CODEOWNERS (N1, N2, N4).
- [x] g-3 overlay `%LOCALAPPDATA%` check (Info).
- [x] g-4 03-security wording + entries; jsonc nits.

## Verification
- Cargo env on this machine: `CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4`;
  wrap long commands in `timeout`.
- `cargo nextest run -p k8x-core --locked -E 'binary(packaging) | binary(guard_scripts)'` — all green.
- `cargo nextest run -p k8x-kube --locked -E 'binary(overlay)'` on Windows — all green.
- `cargo nextest run -p k8x-config --locked` — all green (as_str change).
- `just check`, then `BASE_REF=ai/cc/p1-integration just guard`.

## Red / pin record (planner, `[red]` commit; Windows)
- k8x-core packaging + guard_scripts: 52 run, **5 failed**:
  - `zag_zone_a_and_codeowners_cover_the_new_guard_inputs` (`crates/k8x-app/Info.plist` missing in `[zone_a]`);
  - `zag_n0_renaming_a_zone_a_file_away_is_a_zone_a_change` (no `[A]` for the rename source);
  - `zag_n0_renaming_a_test_file_away_is_a_deleted_test` (no finding);
  - `zag_n0_case_variants_and_new_zone_a_paths_are_zone_a` (`.CARGO/config.toml` not `[A]`);
  - `zag_n0_case_variant_test_dir_deletion_is_reported` (no finding).
  The 3 `zag_control_*` and the 7 packaging `zag_*` PINs pass.
- k8x-kube overlay (Windows): `zag_base_dir_windows_accepts_only_drive_letter_local_app_data` fails (UNC accepted).
- Planner harness fix after `[red]` (separate commit, before `[green]`): in
  `zag_n0_case_variants_and_new_zone_a_paths_are_zone_a`, the case variant `CRATES/K8X-CONFIG/src/lib.rs` was
  replaced by `.GITHUB/workflows/evil.yml`. On a case-insensitive file system, the temp repo already had `crates/`,
  so git recorded the file as `crates/K8X-…` and the exact-path assertion could never match. No assertion was
  weakened. The case was re-checked RED against the pre-fix `zone-guard.sh` (fails at `.CARGO/config.toml`) and
  green with the fix.

## Mutation record (planner; each mutation made the named PIN fail at its assert; files restored)
Repo-file mutations were run against the built `packaging` test binary directly, so a manifest or source mutation
cannot "fail" through a compile error.
- `zag_app_crate_top_level_entries_are_exactly_the_known_set`: `crates/k8x-app/Info.plist`; `crates/k8x-app/permissions/`.
- `zag_no_case_variant_cargo_config_dir`: `crates/k8x-kube/.CARGO/`; `crates/.Cargo/`.
- `zag_tauri_lines_have_no_config_override_tokens_or_env`:
  - `-c../x.json` on the Windows bundle line;
  - `TAURI_APP_PATH=../x cargo tauri build …`;
  - `-- --locked --config env.X=1`;
  - `export tauri_frontend_path=x` in a recipe.
- `zag_tauri_build_detection_is_whitespace_normalised`: `cargo  tauri build` (two spaces); `cargo tauri "build"`.
- `zag_justfile_cargo_installs_come_from_crates_io_locked`:
  - `--git https://example.invalid/x`;
  - `cargo install` without `--locked`;
  - `cargo install --locked tauri-cli --version =2.12.5`.
- `zag_app_manifest_has_no_build_key_in_any_spelling`:
  - `"build" = "x.rs"` and `'build'='x.rs'` in `[package]`;
  - root `package.build = "x.rs"`;
  - `[ "package" ]` + `build= "x.rs"`;
  - inline `package = { build = "x.rs" }`.
- `zag_generate_context_is_called_without_arguments`: `generate_context!("x.json")`; `generate_context! ()`.
- Guard tests: the `zag_control_*` cases pass against the unfixed scripts, so the harness is proven to work. Each RED
  case fails at its path assertion, not at a harness error.

## Follow-ups (design §4)
- Exact versions for `just setup` dev tools; CODEOWNERS case-sensitivity; mapped/subst drives.

## Definition of Done
- [ ] All red → green; no PIN weakened; acceptance tests unchanged since 6b0377e (planner harness fix after `[red]`, recorded in the red/pin record).
- [ ] `just check` + `just guard` green (output in the report).
- [ ] Fable 5.2 security review APPROVE.
- [ ] PR: AI disclosure (claude-code / claude-opus-5-5), Zone A, security checklist.
