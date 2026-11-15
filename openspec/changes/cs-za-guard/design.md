# cs-za-guard — Zone A guard fixes from the Fable 5.2 review of cs-za-hardening

> Planner + Zone A implementer: Claude Opus (DECISIONS #41). Security review: Claude Fable 5.2.
> Source: `openspec/changes/cs-za-hardening/security-review-fable.md` (N0–N4, Info).
> Branch `ai/cc/cs-za-guard` from `ai/cc/p1-integration`.

## 1. Context

`zones.toml` + `scripts/ci/zone-guard.sh` are what stop cheap-model branches (`ai/oc/*`) from editing Zone A. Fable
found that the guard itself can be bypassed by a rename or a case variant (N0), that some Tauri inputs and the
justfile are still Zone C (N1, N2), that some pins are string matches (N2, N3), and that the pins live in a Zone B
file (N4). This change closes those holes without new dependencies, actions or tool versions.

## 2. Target state (frozen)

### 2.1 Guard scripts (N0)

- `zone-guard.sh`: changed files come from `git -c core.quotePath=false diff --no-renames --name-only
  "$BASE_REF"...HEAD`. A rename is reported as delete + add, so the SOURCE path is classified too. `core.quotePath=false`
  keeps non-ASCII paths unquoted, so they still match their globs.
- Path classification is case-insensitive: the path and every glob are lower-cased (`${var,,}`) before
  `[[ path == glob ]]`. `.CARGO/config.toml`, `crates/k8x-app/TAURI.WINDOWS.CONF.JSON`,
  `.GITHUB/workflows/…` are Zone A. The `ai/oc/*` branch check is case-insensitive too.
- `test-integrity.sh`: all three `git diff` calls use `--no-renames` and `core.quotePath=false`. The deleted-test (D)
  and manifest (AM) `case` blocks match on the lower-cased path. The added-line checks (`#[ignore`, `#[allow(`,
  `unsafe`, `unwrap`/`expect`, skip, `eslint-disable`, `dangerouslySetInnerHTML`) stay case-sensitive. A global
  `nocasematch` would flag existing code. The added-line diff uses `:(icase)` pathspecs.
- Consequence (intended): with `--no-renames`, a renamed file appears as fully added (and its old path as deleted).
  The following now produce findings and need `integrity-ack` after human review:
  - moving production code that contains `.unwrap()`, `#[allow(` and similar;
  - renaming a test file, even within `tests/`.

### 2.2 Zone A + CODEOWNERS (N1, N2, N4)

New `[zone_a]` entries, mirrored in `.github/CODEOWNERS`:

| zones.toml | CODEOWNERS | Why |
|---|---|---|
| `crates/k8x-app/Info.plist` | `/crates/k8x-app/Info.plist` | merged into the macOS bundle by tauri-build/bundler (N1) |
| `crates/k8x-app/permissions/*` | `/crates/k8x-app/permissions/` | app-defined ACL permissions (N1) |
| `crates/k8x-app/.taurignore` | `/crates/k8x-app/.taurignore` | dev-watcher input (N1) |
| `justfile` | `/justfile` | runs `cargo tauri build` / `icons` (N2) |
| `crates/k8x-core/tests/packaging.rs` | `/crates/k8x-core/tests/packaging.rs` | the packaging pins (N4) |
| `crates/k8x-core/tests/guard_scripts.rs` | `/crates/k8x-core/tests/guard_scripts.rs` | the guard pins (N4 class) |

The top-level entries of `crates/k8x-app` are frozen to `Cargo.toml, build.rs, capabilities, gen, icons, src,
tauri.conf.json`. Any new entry fails a pin, and adding it is a Zone A change.

### 2.3 Token-based pins (N2, N3, Info)

- In the justfile, the workflows, `build.rs` and the root `.cargo/config[.toml]`:
  - On any non-comment line containing `tauri` (case-insensitive), no token (quotes stripped) may start with `-c` or
    `--config`, and the line may not end with `\`.
  - On any line, these names are banned, upper-cased: `TAURI_CONFIG`, `TAURI_APP_PATH`, `TAURI_FRONTEND_PATH`,
    `TAURI_CLI_CONFIG_DEPTH`, `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR`.
- A line counts as a tauri build when its tokens contain `*tauri` followed by `build`/`bundle`. Spacing, quoting and
  case don't matter. Such a line must be single-spaced with no tabs and must be recognised by the existing
  `is_tauri_build_invocation`, so every za-14 pin also sees it.
- Every justfile `cargo install` (adjacent tokens) must:
  - be on one line;
  - have `--locked`;
  - have no `--git/--registry/--index/--path/--branch/--tag/--rev`;
  - not use `binstall`;
  - pin `tauri-cli` to `--version =2.12.4`.

  Exact versions for the other dev tools are a follow-up (§4).
- `crates/k8x-app/Cargo.toml`: every key is normalised (whitespace and quotes removed, lower-cased) and prefixed by
  its normalised section. `package.build` is refused in any spelling (`"build" =`, `'build'=`, root
  `package.build =`, `[ "package" ]`, an inline `package = { build = … }`).
- `tauri::generate_context!` appears exactly once in `crates/k8x-app/src` and is followed directly by `()`.

### 2.4 Overlay `%LOCALAPPDATA%` (Info)

`base_candidates` in `crates/k8x-kube/src/kubeconfig/overlay.rs` accepts `%LOCALAPPDATA%` only when the first
component is a `Prefix::Disk` or `Prefix::VerbatimDisk`. This is a lexical check, made before any file-system call.
It is the same rule as `k8x-config::settings_dir`, implemented as a private helper; k8x-kube has no dependency on
k8x-config.

UNC, `\\?\UNC\`, `\\.\` device, `\\?\GLOBALROOT` and `\\?\Volume{…}` inputs produce no candidate. `overlay_base_dir`
and `secure_overlay_base` therefore fail closed with the existing "no per-user directory" error. On Windows there is
no fallback to home, as before.

### 2.5 Docs and nits

- `docs/agent/03-security.md`:
  - "local drive path" → "drive-letter path (mapped/subst drives are not detected)";
  - add the overlay rule;
  - add the new Zone A entries to the Packaging line and the zones table;
  - add one sentence on guard behaviour (renames count as delete + add, case-insensitive path matching).
- `crates/k8x-config/src/jsonc.rs`: the `has_duplicate_root_name` doc example regains its escape (`"a\u0062"` equals
  `"ab"`). `prop.name.clone().into_string()` → `prop.name.as_str()`: the same decoded value (jsonc-parser 0.34
  `ObjectPropName::as_str`), without the clone. It is kept only if it borrow-checks; the za-07 escaped-duplicate test
  guards it.

## 3. Tests

### 3.1 `crates/k8x-core/tests/guard_scripts.rs` (new, Zone A)

Each case builds a throwaway repo under `CARGO_TARGET_TMPDIR` and runs the REAL script against the REAL
`zones.toml` (`ZONES_FILE`, forward slashes).

Git is isolated:
- `GIT_CONFIG_NOSYSTEM=1`;
- `GIT_CONFIG_GLOBAL` = an empty file;
- the `GIT_DIR`/`GIT_INDEX_FILE`/`GIT_WORK_TREE`/… variables and `INTEGRITY_ACK`/`GITHUB_OUTPUT`/`ZONES_FILE` are
  removed;
- the author/committer come from the environment.

On Windows, bash is Git for Windows' `usr/bin/bash.exe`, derived from `git --exec-path`. It is never the System32
WSL launcher, and the test fails loudly if it is missing.

Every assertion checks the exact exit code AND the reported path.

| Test | Kind |
|---|---|
| `zag_control_zone_c_edit_on_cheap_branch_passes` | PIN (exit 0, `zoneA=0`) |
| `zag_control_zone_a_edit_on_cheap_branch_fails` | PIN (exit 1 + `[A]` path; `ai/cc/x` exit 0) |
| `zag_control_test_integrity_clean_diff_is_ok` | PIN |
| `zag_n0_renaming_a_zone_a_file_away_is_a_zone_a_change` | RED |
| `zag_n0_renaming_a_test_file_away_is_a_deleted_test` | RED |
| `zag_n0_case_variants_and_new_zone_a_paths_are_zone_a` | RED (case variants + all §2.2 paths; Zone C control) |
| `zag_n0_case_variant_test_dir_deletion_is_reported` | RED |

### 3.2 `crates/k8x-core/tests/packaging.rs`, section `cs-za-guard`

| Test | Kind |
|---|---|
| `zag_zone_a_and_codeowners_cover_the_new_guard_inputs` | RED |
| `zag_app_crate_top_level_entries_are_exactly_the_known_set` | PIN |
| `zag_no_case_variant_cargo_config_dir` | PIN |
| `zag_tauri_lines_have_no_config_override_tokens_or_env` | PIN |
| `zag_tauri_build_detection_is_whitespace_normalised` | PIN |
| `zag_justfile_cargo_installs_come_from_crates_io_locked` | PIN |
| `zag_app_manifest_has_no_build_key_in_any_spelling` | PIN |
| `zag_generate_context_is_called_without_arguments` | PIN |

### 3.3 `crates/k8x-kube/tests/overlay.rs`

`zag_base_dir_windows_accepts_only_drive_letter_local_app_data` (`cfg(windows)`) is RED. It is verified on Windows
by the implementer and the reviewer, because CI runs Ubuntu only (same as cs-za-hardening R6).

## 4. Follow-ups (not in this change)

- Exact `--version =X.Y.Z` for `just setup` dev tools (cargo-nextest, cargo-deny, rust-analyzer-mcp,
  rust-docs-mcp). Needs a maintainer choice of versions.
- GitHub CODEOWNERS matching is case-sensitive. Case-variant paths are caught by zone-guard and, for `.cargo` and
  `tauri*`, by the pins, but GitHub will not auto-request the code owner for them.
- Mapped/subst drive letters pass the lexical drive-letter check (`settings_dir` and overlay). This is accepted
  residual risk.

## 5. Threat model (mini)

| Threat | Mitigation |
|---|---|
| Cheap branch moves a Zone A file to a Zone C path and edits it there | `--no-renames`: the source path is classified Zone A ⇒ exit 1 |
| Case-variant config (`.CARGO/config.toml`, `TAURI.WINDOWS.CONF.JSON`) honoured on Windows/macOS | lower-cased matching in zone-guard; `.cargo`/`tauri*` case pins |
| Test removed by renaming it out of `tests/` | `--no-renames` in test-integrity ⇒ "test bị xoá" |
| Cheap branch edits the justfile or the pins that guard it | justfile, packaging.rs and guard_scripts.rs are Zone A |
| Overlay dir on an SMB share (NTLM leak) | drive-letter-only `%LOCALAPPDATA%`, before any fs call |
| Harness silently broken ⇒ false green | exact exit code + reported path in every assertion; positive controls |
