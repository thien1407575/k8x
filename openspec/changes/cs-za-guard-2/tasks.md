# cs-za-guard-2 — Tasks

> Routing (DECISIONS #41):
> - Zone A, implemented by **Claude Opus** (planner + implementer for this guard-only change).
> - Branch `ai/cc/cs-za-guard-2` (from `ai/cc/p1-integration` @7d26218).
> - Security review by **Claude Fable 5.2** before merge.
> - Acceptance tests are READ-ONLY after `[red]`. No new dependencies, actions or tool versions.

## Before any code
- [x] Design gate: `design-review.md` (`VERDICT: APPROVED`, `Reviewed-Commit` = the last commit touching
      `feature.md`). The spec owner pre-approved this guard-only change.

## Allowed files
- `scripts/ci/zone-guard.sh` — design §2.1.
- `scripts/ci/test-integrity.sh` — design §2.2.
- `zones.toml`, `.github/CODEOWNERS` — design §2.3 only.
- `docs/agent/03-security.md` — design §2.6.
- `openspec/changes/cs-za-guard-2/**`.
- Acceptance tests (planner, `[red]` commit; READ-ONLY afterwards):
  - `crates/k8x-core/tests/guard_scripts.rs`: harness `isolate` / `stage_entry` / `commit_staged` /
    `commit_contents`, plus the `zag2_*` section;
  - `crates/k8x-core/tests/packaging.rs`: section `cs-za-guard-2`, appended only.

## Implementation
- [x] g2-1 zone-guard: raw `-z`, symlink/gitlink, `$f/`, fail closed.
- [x] g2-2 test-integrity: `-z`, `--text --no-ext-diff --no-textconv` + explicit prefixes, header state machine, TAB
      strip, unparsed-header finding, fail closed.
- [x] g2-3 zones.toml + CODEOWNERS.
- [x] g2-4 03-security.

## Verification
- Cargo env: `CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4`; wrap in `timeout`.
- `cargo nextest run -p k8x-core --locked -E 'binary(packaging) | binary(guard_scripts)'` — all green.
- `just check`, then `BASE_REF=ai/cc/p1-integration just guard`.

## Red / pin record (planner, `[red]` commit; Windows)
k8x-core packaging + guard_scripts: 69 run, **12 failed**. Each fails at its intended assertion, not at a harness
error:
- `zag2_zone_a_and_codeowners_cover_justfiles_gitattributes_gitmodules` (`.justfile` missing);
- `zag2_m1_c_quoted_paths_are_classified_zone_a` (`a"b.rs` not `[A]`);
- `zag2_m1_c_quoted_diff_header_fails_closed` (no finding);
- `zag2_m2_symlink_named_like_a_zone_a_dir_is_zone_a` (`.cargo` not `[A]`);
- `zag2_m2_any_symlink_or_gitlink_is_zone_a` (`docs/link` not `[A]`);
- `zag2_info_justfiles_gitattributes_gitmodules_are_zone_a` (`.justfile` not `[A]`);
- `zag2_m3_space_in_file_name_does_not_hide_added_lines`;
- `zag2_m3_gitattributes_minus_diff_does_not_hide_added_lines`;
- `zag2_m3_nul_byte_does_not_hide_added_lines`;
- `zag2_m3_diff_noprefix_config_does_not_hide_added_lines`;
- `zag2_m3_textconv_driver_does_not_hide_added_lines` (the five M3 tests: no unwrap finding);
- `zag2_unknown_base_ref_fails_closed` (zone-guard exits 0).

The harness control `zag2_control_plain_unwrap_is_flagged` and the 4 new packaging PINs pass. So do all the
cs-za-guard tests, under the new all-`GIT_*` env clearing.

Harness note: the NUL-byte case first used `nul.rs`, a reserved device name on Windows, so `git add` failed. It was
renamed to `zerobyte.rs` before the `[red]` commit.

## Mutation record (planner; each made the named PIN fail; files restored; run against the built binary)
- `zag2_tauri_and_cargo_install_lines_are_allowlisted_exactly`:
  - `cargo tauri -v build`;
  - `cargo +stable install`;
  - `cargo install tauri-cli@2.12.4`;
  - `--config x` on the install line;
  - `cargo binstall foo`.
- `zag2_app_manifest_keys_and_headers_are_bare`:
  - quoted or escaped `"bui\u006cd"` key;
  - `[ "package" ]`;
  - root `package.links = "x"`.
- `zag2_generate_context_cannot_be_aliased_or_rewritten`:
  - `generate_context !()`;
  - `use tauri::generate_context as gc;`;
  - `c.config_mut()`.
- `zag2_root_cargo_dir_is_a_real_directory_if_present`: `.cargo` as a regular file.

## Post-green check (implementer, manual; no test added after `[red]`)
- A throwaway repo staged `crates/k8x-config/x<LF>::error::pwn.rs` and deleted `crates/k8x-demo/tests/x<LF>::error::pwn.rs`
  via `--cacheinfo`. zone-guard printed `[A] crates/k8x-config/x\n::error::pwn.rs` on one line, with a literal `\n`,
  and exited 1. test-integrity printed `test bị xoá: …x\n::error::pwn.rs` and the fail-closed header finding, each on
  one line, and exited 1.

## Follow-ups (design §4)
- `guard.yml` base-ref scripts, Unicode/8.3 folding, Zone B `build.rs`, shell-level obfuscation.

## Definition of Done
- [ ] All red → green; no PIN weakened; acceptance tests unchanged since `[red]`.
- [ ] `just check` + `just guard` green (output in the report).
- [ ] Fable 5.2 security review APPROVE.
- [ ] PR: AI disclosure (claude-code / claude-opus-5-5), Zone A, security checklist.
