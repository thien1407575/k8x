# cs-za-hardening — Tasks

> Routing (DECISIONS #41):
> - Both slices are **Zone A**, implemented by **Claude Opus** (main session or `implementer` subagent on the Opus
>   model), never Sonnet or OpenCode.
> - Branch `ai/cc/cs-za-hardening` (from `ai/cc/p1-integration`).
> - Security review by **Claude Fable 5.2** (`security-reviewer`, Fable model) before each slice is proposed for merge.
> - No slice starts before `design-review.md` says `VERDICT: APPROVED` with a matching `Reviewed-Commit`
>   (DECISIONS #28).
> - Acceptance tests are READ-ONLY. Escalate after 2 CI failures.
> - No new dependencies, actions or tool versions.

## Before any code
- [ ] Maintainer: answer `design.md` §6 Q1–Q3. The defaults apply if unanswered; a changed answer means the planner
      re-edits the tests first.
- [ ] Design gate: Claude reviews `feature.md` (written by the planner because no UI is involved; `ui-ux.md` N/A) and
      writes `design-review.md` (`VERDICT` + `Reviewed-Commit`).

## Allowed files — za-14 (Zone A, Claude Opus)
- `zones.toml` — add the 6 `[zone_a]` patterns of design §2.1. Nothing else.
- `.github/CODEOWNERS` — add the 5 mirror lines (design §2.1; `.cargo/` unanchored). Nothing else.
- `crates/k8x-app/tauri.conf.json` — remove `"appimage"` from `bundle.targets`. Nothing else.
- `justfile` — the `icons` recipe and the OS-attributed `bundle` recipes exactly as in design §2.1. Other recipes
  untouched.
- `docs/agent/03-security.md` — Tauri specifics, Packaging line only (design §2.1).
- `openspec/changes/cs-za-hardening/evidence/EVD-cs-za-hardening-1.txt`, `EVD-cs-za-hardening-2.txt`,
  `security-review-za-14.md`.
- Read-only: `crates/k8x-core/tests/packaging.rs`, `.github/workflows/*` (no change needed; every workflow PIN is
  green), `crates/k8x-app/build.rs`, `crates/k8x-app/Cargo.toml`, `crates/k8x-app/capabilities/*`.

## Allowed files — za-07 (Zone A, Claude Opus)
- `crates/k8x-config/src/settings.rs` — D1 (duplicate detection in `parse_inner` or a private helper) and D3
  (Windows prefix check in `settings_dir`, before any fs call).
- `crates/k8x-config/src/jsonc.rs` — D2 (`skip_trivia` whitespace parity); a `pub(crate)` duplicate-name helper if
  D1 lives there.
- `docs/agent/03-security.md` — Data handling, Settings store line. Add "duplicate known keys load as corrupt
  defaults; Windows settings dir must be a local drive path (UNC/device refused before any fs access)".
- `openspec/changes/cs-za-hardening/evidence/EVD-cs-za-hardening-1.txt` (append), `security-review-za-07.md`.
- Read-only: `crates/k8x-config/tests/settings.rs`, `crates/k8x-config/src/{error.rs,layered.rs,lib.rs}`,
  `crates/k8x-config/Cargo.toml`.

## Verification
- Cargo env on this machine: `CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4`;
  wrap long commands in `timeout`.
- za-14: `cargo nextest run -p k8x-core --locked -E 'binary(packaging)'` — 37/37 green (4 RED → green, 33 stay
  green). Then on Windows, `just bundle` with the pinned CLI (EVD-2) and once with a mismatching or absent CLI.
- za-07: `cargo nextest run -p k8x-config --locked -E 'binary(settings)'` — 39/39 green on Windows (5 RED → green;
  `cfg(windows)` tests included). Run `just check` on Linux CI for the cross-platform subset.
- Every stage: `just check`, then `BASE_REF=ai/cc/p1-integration just guard`. The zone-guard passes on `ai/cc/*`.
  Test-integrity should be clean: the only pre-existing test line changed is the `ALLOWED_BUNDLE_TARGETS` constant,
  in the planner's `[red]` commit.
- No `just ui-check` (no `ui/` change), no `just it` (no kube I/O).

## Red / pin record (planner, `[red]` commit)
- Packaging: 37 run, **4 failed** — `bundle_targets_are_explicit_installer_formats` (len 7 ≠ 6),
  `za14_zone_a_and_codeowners_cover_every_tauri_config_input` (`crates/k8x-app/tauri*` missing),
  `za14_every_tauri_build_names_allowed_bundles` (justfile `cargo tauri build -- --locked` lacks `--bundles`),
  `za14_tauri_recipes_enforce_the_cli_version` (`icons` first command is `echo …`).
- Settings (Windows): 39 run, **5 failed** (on Linux 4 — the L4 test is `cfg(windows)`; Windows-only tests are verified locally, CI runs nextest on Ubuntu only):
  - `za07_duplicate_known_keys_parse_as_corrupt_defaults` (no warning);
  - `za07_duplicate_typed_delete_file_is_backed_up_by_apply` (no Corrupt);
  - `za07_duplicate_typed_delete_file_is_backed_up_by_reset` (no `.bak`);
  - `za07_reset_handles_any_parser_whitespace_before_a_comma` (NBSP → "Unexpected token");
  - `za07_windows_settings_dir_accepts_only_drive_letter_paths` (`\\127.0.0.1\…` accepted).

## Mutation record (planner; every mutation made its named PIN fail at the intended assert; files restored)
- **M1 config files:** `tauri.windows.conf.json`, `Tauri.toml`, `TAURI.LINUX.CONF.JSON` →
  `za14_no_platform_or_alternate_tauri_config_files`.
- **M1 override flags/env:** `-c ../x.json`, `--config x` after `--`, workflow env `TAURI_CONFIG`,
  `.cargo/config.toml [env] TAURI_CONFIG` at the root, plus any `.cargo/` in `crates/`, `crates/k8x-app/` or `crates/k8x-kube/`, `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` →
  `za14_no_config_override_in_build_scripts`.
- **M1 build script:** `build.rs` emitting `rustc-env`; `build = "other.rs"` in the app manifest →
  `za14_build_script_is_the_stock_tauri_build`.
- **M2 bundles:** baseline first, with the justfile fixed (test passes). Then the matrix `deb,rpm,appimage`, the matrix
  `updater`, and `--bundles ${{ matrix.bundles }}` → `za14_every_tauri_build_names_allowed_bundles`.
- **L1:** `=2.12.5`, `2.12.4` without `=`, `--git`, `--registry=`, no `--locked`, `cargo binstall` →
  `za14_workflow_cargo_installs_are_exact_and_locked`.
- **L2:** pnpm without `--frozen-lockfile`; tauri build without `-- --locked` →
  `za14_lockfiles_are_enforced_separately`.
- **L3 workflow:** `secrets['X']`, `secrets: inherit`, `${{github.event…}}`, job-level `permissions`, extra
  `id-token: write`, `workflow_dispatch`, extra push branch, `pull_request.types` →
  `za14_build_check_triggers_and_permissions_are_exact`.
- **L3 uses:** flow-style `- {uses: …}`, quoted tag, extra spaces → `za14_every_uses_line_is_in_the_recognised_form`.
- **L4:** a second rust-cache; `save-if: true` → `za14_every_rust_cache_saves_only_from_main`.
- **L5:** `devUrl`, `beforeBuildCommand`, `additionalBrowserArgs`, `proxyUrl`, `macOSPrivateApi`, `bundle.resources`,
  `bundle.externalBin`, `bundle.windows.nsis`, `bundle.windows.wix`, `bundle.linux.deb`, `webviewInstallMode`
  fixedRuntime, root `plugins` → `za14_tauri_conf_keys_are_allowlisted`.
- **L5 settings:**
  - Store dir check following links plus `is_link_like` off → junction PIN fails.
  - Backup rename error ignored → `.bak`-dir PIN fails.
  - `fs::copy` over the target instead of `rename` → hard-link PIN fails.

## Follow-ups (not in this change; see design §4)
- CS-07 L6 (sweep orphaned `settings.json.tmp-*` and surface persistent write failures), I1, I2, I3.
- build-check `paths` filter: add `.cargo/**`. NSIS SHA-1. Cold-cache timeout. CSP `base-uri` / `form-action` /
  `object-src` (each needs its own Zone A review).
- AppImage back in (CS-14b): only with hash-verified or mirrored linuxdeploy / AppRun / plugin-appimage.

## Archive note
`specs/packaging/spec.md` MODIFIES a requirement introduced by `cs-14-packaging`, so **archive `cs-14-packaging`
first**. Otherwise `openspec archive` refuses the MODIFIED delta (the target spec does not exist yet).

## Definition of Done
- [ ] za-14: 4 RED → green, 37/37 packaging. `just check` + `just guard` green. EVD-1/2 recorded. Fable APPROVE in
      `security-review-za-14.md`.
- [ ] za-07: 5 RED → green, 39/39 settings on Windows. `just check` + `just guard` green. EVD-1 appended. Fable
      APPROVE in `security-review-za-07.md`.
- [ ] Acceptance test files unchanged since `[red]`. No new `unsafe` / dependencies / public API.
- [ ] Spec-owner follow-ups at merge: `docs/vi/DECISIONS.md` only if Q1–Q3 differ from defaults; PLAN §10 Linux
      formats note (AppImage deferred); `docs/vi/TASKS.md` row for cs-za-hardening.
- [ ] PR from template: AI disclosure (claude-code / claude-opus-5-5), Zone A, security checklist, Evidence
      (EVD-1/2/3).
