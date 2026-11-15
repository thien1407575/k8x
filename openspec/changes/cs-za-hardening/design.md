# cs-za-hardening — Zone A hardening from the Fable 5.2 re-reviews

- Zone: **A** for both slices (`zones.toml`: `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/*`, `zones.toml`,
  `.github/*`, `docs/agent/*`). `justfile` is Zone C but is changed and reviewed inside za-14. Acceptance tests:
  `crates/k8x-core/tests/packaging.rs` is **Zone B** (`crates/k8x-core/*`), `crates/k8x-config/tests/settings.rs` is
  **Zone A**. Both are written by the planner and are READ-ONLY for the implementer.
- Implementer: **claude/opus** for both slices (DECISIONS #41: Zone A code by Claude Opus, never Sonnet or
  OpenCode). Security review: **Claude Fable 5.2** (`security-reviewer` subagent with the Fable model) before each
  slice is proposed for merge.
- New dependencies: **NONE** (no crate, npm package, GitHub Action or tool version change).
- UI: **none**, so `ui-ux.md` is N/A. The design gate (DECISIONS #28) still applies: `feature.md` plus an APPROVED
  `design-review.md` must exist before either slice is coded.
- Sources: `openspec/changes/cs-14-packaging/security-review-fable.md` (M1, M2, L1–L6, Info) and
  `openspec/changes/cs-07-settings/security-review-fable.md` (L1–L6, I1–I3).

## 1. Context

Both re-reviews APPROVE (no Critical/High). Their main point is that the acceptance tests do not pin what they claim
to pin. This change tightens the tests first. Every new test is labelled RED (fails now, the slice fixes it) or PIN
(green now; mutation-checked so that it fails on the violation it names). It then fixes the RED items with the
smallest Zone A edit. No public Rust/TS API changes.

## 2. Slice za-14 — packaging inputs (Fable CS-14 M1, M2, L1–L6)

### 2.1 Target state (frozen)

**`zones.toml` `[zone_a]`** gains exactly these patterns. The existing `"crates/k8x-app/tauri.conf.json"` entry may
stay; it is subsumed.

```toml
  "crates/k8x-app/tauri*",
  "crates/k8x-app/Tauri*",
  "crates/k8x-app/build.rs",
  "crates/k8x-app/Cargo.toml",
  ".cargo/*",
  "*/.cargo/*",
```

**`.github/CODEOWNERS`** (Zone A section) gains the mirror lines, each owned by the maintainer:
`/crates/k8x-app/tauri*`, `/crates/k8x-app/Tauri*`, `/crates/k8x-app/build.rs`, `/crates/k8x-app/Cargo.toml`, and
`.cargo/` **unanchored** so it matches at any depth.

Cargo merges `.cargo/config.toml` from the working directory and **every parent**. The app build runs from
`crates/k8x-app`, so `crates/k8x-app/.cargo/`, `crates/.cargo/` and the root `.cargo/` all reach it. The tests
therefore forbid any `.cargo/` under `crates/` (that is, `crates/.cargo` and `crates/*/.cargo`). A root
`.cargo/config[.toml]`, if one is ever added, must not mention `TAURI_CONFIG` or the tools mirror.

- `Cargo.toml` and `.cargo/*` are a **planner addition** beyond Fable's literal list (Q1).
  - `[package] build = "x.rs"` in the app manifest replaces the Zone A `build.rs`.
  - A `.cargo/config.toml` `[env]` table can set `TAURI_CONFIG` for every rustc, and the `generate_context!` proc
    macro merges that variable over `tauri.conf.json`.
  - Both are in the same class as M1.

**`crates/k8x-app/tauri.conf.json`:** `bundle.targets` = `["nsis", "msi", "app", "dmg", "deb", "rpm"]`. Nothing else
changes.

**Spec-owner ruling R1 (M2):** the frozen target set changes from 7 to 6. The planner edited the existing constant
`ALLOWED_BUNDLE_TARGETS` in `packaging.rs`; this is the only edit to a pre-existing test line. AppImage returns only
in a later Zone A change, after the tauri-bundler linuxdeploy / AppRun / plugin-appimage downloads are
hash-verified or mirrored.

**`justfile`:** the recipes below must take exactly this shape. The comments are free text; the commands are frozen.

```just
# Regenerate desktop icons from the SVG source (CS-14). Fails unless `cargo tauri` is tauri-cli 2.12.4.
icons:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri icon icons/source/k8x.svg -o icons
    cd crates/k8x-app/icons && find . -mindepth 1 -maxdepth 1 \( -name android -o -name ios -o -name 'Square*Logo.png' -o -name StoreLogo.png -o -name 64x64.png \) -exec rm -r {} +

# Host-OS release bundle (local only; CS-14). No AppImage until linuxdeploy downloads are hash-verified.
[windows]
bundle:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri build --bundles nsis,msi -- --locked

[macos]
bundle:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri build --bundles app,dmg -- --locked

[linux]
bundle:
    test "$(cargo tauri --version)" = "tauri-cli 2.12.4"
    cd crates/k8x-app && cargo tauri build --bundles deb,rpm -- --locked
```

- The planner checked two things with just 1.59.0. Same-name recipes behind `[windows]`/`[macos]`/`[linux]` are
  accepted. A failing `test` line aborts the recipe (exit 1) under the repo's `bash -euo pipefail` shell.
- The pinned CLI prints exactly `tauri-cli 2.12.4` for `cargo tauri --version`.
- If the CLI is missing, the command substitution is empty and `test` fails, which is also correct.

**`docs/agent/03-security.md`**, Tauri specifics, Packaging line. Replace "AppImage stays out of CI until linuxdeploy
downloads are hash-verified" with "AppImage is excluded from `bundle.targets` and from every `cargo tauri build`
(always called with explicit `--bundles`) until linuxdeploy downloads are hash-verified". Then add one sentence:
"Only `tauri.conf.json` configures Tauri: platform/alternate config files, `--config`/`-c`, `TAURI_CONFIG` and
`TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` are forbidden; `crates/k8x-app/{tauri*,Tauri*,build.rs,Cargo.toml}` and `.cargo/` at any depth (`.cargo/*`, `*/.cargo/*`)
are Zone A."

`build-check.yml` needs **no change**: every new workflow test is a PIN and is green on the current file.

### 2.2 Tests (`crates/k8x-core/tests/packaging.rs`, section `cs-za-hardening slice za-14`)

| Test | Item | State now |
|---|---|---|
| `bundle_targets_are_explicit_installer_formats` (existing, constant 7 → 6) | M2 | **RED** (conf lists 7) |
| `za14_zone_a_and_codeowners_cover_every_tauri_config_input` | M1 | **RED** |
| `za14_every_tauri_build_names_allowed_bundles` | M2 | **RED** (justfile `bundle` has no `--bundles`) |
| `za14_tauri_recipes_enforce_the_cli_version` | L6 | **RED** (`icons` only echoes) |
| `za14_no_platform_or_alternate_tauri_config_files` (case-insensitive scan of `crates/k8x-app`) | M1 | PIN |
| `za14_no_config_override_in_build_scripts` (`TAURI_CONFIG`, tools mirror, `-c`/`--config` on tauri lines; justfile, workflows, `build.rs`, root `.cargo/config[.toml]`; no `.cargo/` under `crates/` or `crates/*/`) | M1 | PIN |
| `za14_build_script_is_the_stock_tauri_build` (`build.rs` exact; no `build =` in app manifest) | M1 | PIN |
| `za14_workflow_cargo_installs_are_exact_and_locked` (all workflows: `--locked`, `--version =X.Y.Z`, no `--git/--registry/--index/--path/--branch/--tag/--rev`, no binstall; tauri-cli exactly `=2.12.4`, once; build-check uses no install-action / `tauri-cli@`) | L1 | PIN |
| `za14_lockfiles_are_enforced_separately` (`--frozen-lockfile` on every pnpm install; every tauri build ends `-- --locked`) | L2 | PIN |
| `za14_build_check_triggers_and_permissions_are_exact` (`on:` = `pull_request{paths}` + `push{branches: [main]}`; single column-0 `permissions:` with only `contents: read`; no `secrets`/`github.event`, case-insensitive) | L3 | PIN |
| `za14_every_uses_line_is_in_the_recognised_form` (all workflows: `[- ]uses: owner/repo[/path]@<sha40> [# c]` only) | L3 | PIN |
| `za14_every_rust_cache_saves_only_from_main` (#rust-cache == #save-if, all exact) | L4 | PIN |
| `za14_tauri_conf_keys_are_allowlisted` (root / `app` / `app.windows[0]` / `bundle` / `bundle.windows` / `bundle.linux` (empty) / `bundle.macOS` allowlists; `build` exact; `webviewInstallMode` absent or `downloadBootstrapper`) | L5 | PIN |

The pre-existing tests stay unchanged. They are weaker but still true, and the new tests sit beside them.

### 2.3 Mutation check of the PINs (planner, before commit)

Each mutation was applied to the working tree. The planner ran the named test, confirmed it FAILED, and restored the
file. The full list is in `tasks.md` §Mutation record. Highlights:
- `tauri.windows.conf.json`, `Tauri.toml` and `TAURI.LINUX.CONF.JSON` files.
- `-c` / `--config` on the tauri build line, including after `--`.
- `TAURI_CONFIG` in workflow env and in `.cargo/config.toml`.
- A `build.rs` that emits `rustc-env`, and `build =` in the app manifest.
- tauri-cli `=2.12.5` and `2.12.4` (no `=`), plus `--git`, `--registry=`, a missing `--locked`, and binstall.
- `secrets['X']`, `secrets: inherit`, `${{github.event…}}`, job-level permissions, an extra permission,
  `workflow_dispatch`, extra push branches, and `pull_request.types`.
- Flow-style / quoted / extra-space `uses`, a second rust-cache, and `save-if: true`.
- `devUrl`, `beforeBuildCommand`, `additionalBrowserArgs`, `proxyUrl`, `macOSPrivateApi`, `resources`, `externalBin`,
  nsis `installerHooks`, `wix`, deb scripts, `fixedRuntime` and root `plugins`.

### 2.4 Mini threat model (za-14)

- **Inputs:** repository files read by `tauri-build`, `tauri-codegen`, `tauri-cli` and Cargo at build time:
  - `tauri*.conf.json*` and `Tauri*.toml`;
  - `build.rs` and the app `Cargo.toml`;
  - `.cargo/config.toml`;
  - CLI flags and env in the justfile and workflows.
- **Trust:** any Zone C/B author, including cheap models.
- **Can break:**
  - The CSP, capabilities or window config of the shipped app, through a silently merged override.
  - Code execution on developer machines through unverified AppImage tool downloads.
  - Supply-chain drift through the CLI version or install source.
- **Mitigations:**
  - Every config input is Zone A (CODEOWNERS + zone-guard).
  - The tests forbid the override channels.
  - Every build names its bundles (allowlist without `appimage`).
  - The CLI version is enforced at run time in the justfile and pinned in CI.
- **Residual:**
  - A developer can still run `cargo tauri build` by hand without `--bundles` (documented in `03-security.md`).
  - Repo tests cannot pin Cargo config outside the repo: `.cargo/` in directories above the checkout, and
    `$CARGO_HOME/config.toml`. Both are the developer's or runner's own environment.
  - WiX/NSIS downloads stay as reviewed (WiX SHA-256, NSIS SHA-1 — Info).

## 3. Slice za-07 — settings store (Fable CS-07-0 L1, L2, L4, L5)

### 3.1 Behaviour (frozen)

**D1 — duplicate known keys (L1).**
- Trigger: the root object holds a property name more than once, where that name is any `SettingKey::as_str()` value
  or `settingsVersion`.
- Comparison is on the **decoded** name, as serde sees it: `"confirm.typed\u0044elete"` duplicates
  `"confirm.typedDelete"`.
- Result: `parse_settings` / `load` return exactly `warnings == [Corrupt]`, default values, `modified` empty and
  `writable == true`, the same as any other corrupt file.
- Consequences through the existing code paths, with no extra branching: the next `apply` or `reset` (any keys) backs
  the original up byte-exact to `settings.json.bak` and writes a fresh file. `typedDelete` therefore stays ON until
  the user writes again.
- Duplicate **unknown** keys are unchanged: one `UnknownKey` warning, other keys applied.
- Constraints:
  - Detection runs after the nesting pre-scan, on text that is at most 256 KiB.
  - Detection must not log or echo values.
  - Implementation suggestion (not frozen): walk `parse_to_ast` root properties once inside `parse_inner`.
  - Any helper stays `pub(crate)`.

**D2 — trivia == parser whitespace (L2).** `jsonc::skip_trivia` treats exactly the bytes and characters that
jsonc-parser 0.34.0 skips (`scanner.rs` 371–387) as whitespace:
- `' '`, `\t`, `\n`, `\r`, `0x0B`, `0x0C`;
- for a byte ≥ 0x80, the decoded `char` when `char::is_whitespace()` is true, advancing by `len_utf8()`.

Comment handling is unchanged. The index must always stay on a UTF-8 char boundary. A short comment cites the parser
version, because a jsonc-parser bump must re-check parity.

**D3 — Windows settings dir (L4).** On Windows, `settings_dir` accepts `local_app_data` only when its first
component is `Component::Prefix` of kind `Prefix::Disk` (`C:\…`) or `Prefix::VerbatimDisk` (`\\?\C:\…`). Every other
prefix returns `ConfigError::NotWritable`:
- `UNC`, `VerbatimUNC`;
- `DeviceNS` (`\\.\pipe`, `\\.\C:`);
- `Verbatim` (`\\?\GLOBALROOT…`).

This check runs **before any file-system call** (`canonicalize`), so no SMB/NTLM connection and no device open.
macOS/Linux behaviour is unchanged. The app layer already maps `NotWritable` from `settings_dir` to the `NoDirectory`
warning (read-only defaults); that mapping is not changed here.

**D4 — trust-path pins (L5).** No code change is expected; the tests pin current behaviour:
- A junction as the store dir is `Untrusted`: defaults, read-only, nothing written behind it.
- A hard-linked `settings.json` is replaced by rename and never written through.
- A `settings.json.bak` that is a directory makes `apply`/`reset` fail with `ConfigError::Io`, leaves the original
  file byte-identical and leaves no temp file.

**D5 — L3 recorded as mitigated, no store change.**
- Case: `settingsVersion` > 1 with `confirm.typedDelete: false`. It reads as typed=false, read-only (CS-07 design D5).
- Mitigation: the UI uses `confirmTypedDelete || !writable` (CS-07 07-2 M2), so typed delete is ON whenever the store
  is read-only.
- Why no store change: making the store itself force `true` would contradict the frozen CS-07 D5 snapshot semantics.

### 3.2 Frozen interfaces

No public signature changes. These stay exactly as in `openspec/changes/cs-07-settings/design.md` §3.1:
- `parse_settings`, `settings_dir`, `SettingsDirEnv`, `SettingsStore::{new, path, dir, load, apply, reset}`;
- `remove_key_preserve`, `load_jsonc`;
- `SettingsWarning`, `ConfigError`.

New items must be private or `pub(crate)`.

### 3.3 Tests (`crates/k8x-config/tests/settings.rs`, section `cs-za-hardening za-07`)

| Test | Item | State now |
|---|---|---|
| `za07_duplicate_known_keys_parse_as_corrupt_defaults` (true/false both orders, escaped duplicate, duplicate `settingsVersion` 99/1, duplicate theme, 2 and 65 duplicates) | L1 | **RED** |
| `za07_duplicate_typed_delete_file_is_backed_up_by_apply` (2, 65) | L1 | **RED** |
| `za07_duplicate_typed_delete_file_is_backed_up_by_reset` (2 → reset all, 65 → reset typedDelete) | L1 | **RED** |
| `za07_reset_handles_any_parser_whitespace_before_a_comma` (NBSP, VT, U+3000, U+2028; `remove_key_preserve` + store reset) | L2 | **RED** |
| `za07_windows_settings_dir_accepts_only_drive_letter_paths` (`cfg(windows)`) | L4 | **RED** |
| `za07_unknown_duplicate_keys_stay_a_plain_unknown_key_warning` | L1 scope | PIN |
| `za07_apply_appends_after_any_parser_whitespace_before_a_trailing_comma` | L2 | PIN |
| `za07_windows_junction_store_dir_is_untrusted_and_never_written` (`cfg(windows)`, `cmd /c mklink /J`, fails if mklink fails) | L5 | PIN |
| `za07_hardlinked_settings_file_is_never_written_through` | L5 | PIN |
| `za07_backup_path_occupied_by_a_directory_fails_closed` | L5 | PIN |

The `cfg(windows)` tests (the L4 RED and the junction PIN) run **only locally on Windows**. `ci.yml` runs nextest on
Ubuntu only, and `build-check.yml` runs `cargo tauri build`, not tests. The implementer records the Windows run in
EVD-1, and the Fable reviewer must re-run these tests on Windows. On Linux, 4 of the 5 REDs apply. The
cross-platform PINs also run on Linux.

### 3.4 Mini threat model (za-07)

- **Inputs:**
  - The user's `settings.json`: hand-edited, possibly by another local program; untrusted text up to 256 KiB.
  - `%LOCALAPPDATA%`: process env, possibly redirected by policy or by an attacker who controls the env.
- **Can break:**
  - The typed-delete safety toggle can be turned off silently (L1).
  - The file can become un-resettable (L1, L2).
  - Resolving the settings dir can leak NTLM credentials to a remote host, or open a device (L4).
- **Mitigations:** D1–D3. All failure modes still end in defaults with typedDelete ON. Errors carry key names or
  paths, never values.
- **Residual:**
  - L6: a persistent write failure and orphaned `settings.json.tmp-*` files are not swept.
  - I3: the dir/file swap window between read and write (accepted in CS-07).

## 4. Dropped / follow-ups (recorded, not in this change)

- CS-07 L6, I1 (error-message safety relies on the `serde_json::Value` target), I2 (no own depth guard in
  `set_path_preserve` / `layered.rs`, unreachable today), I3.
- CS-14 Info items:
  - NSIS SHA-1 verification.
  - `.cargo/config.toml` missing from the build-check `paths` filter. `.cargo/*` becomes Zone A here; adding it to the
    filter is a later workflow edit.
  - Cold PR cache vs `timeout-minutes: 60`.
  - CSP lacks `base-uri`, `form-action` and `object-src` (pre-existing; a CSP change needs its own review).
- `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` (Info) is covered by the M1 PIN ban.

## 5. Evidence plan

No UI, so GUI evidence does not apply (DECISIONS #32 also defers manual GUI evidence until the demo).
- **EVD-cs-za-hardening-1:** text log. Planner `[red]` run (exact failing tests) → implementer `[green]` run of
  `binary(packaging)` and `binary(settings)`.
- **EVD-cs-za-hardening-2:** text log. On Windows, `just bundle` with the pinned CLI reaches `cargo tauri build
  --bundles nsis,msi`; with another CLI on PATH (or none) it fails at the version check. The build may be stopped
  once bundling starts.
- **EVD-cs-za-hardening-3:** the Fable 5.2 security review notes for za-14 and za-07 (`security-review-za-14.md`,
  `security-review-za-07.md`).

## 6. Open questions (maintainer; defaults apply if unanswered)

| # | Question | Default |
|---|---|---|
| Q1 | Put `crates/k8x-app/Cargo.toml` and `.cargo/*` in Zone A too (beyond Fable's list)? | **Yes.** The `build =` key and the `[env] TAURI_CONFIG` table bypass M1 otherwise. App dependency bumps then need Opus. |
| Q2 | Drop AppImage from local `just bundle` / `bundle.targets` now (PLAN §10 lists AppImage for Linux)? | **Yes**, until hash-verified (release follow-up CS-14b). deb + rpm cover Linux meanwhile. |
| Q3 | Duplicate `settingsVersion` treated as corrupt too? | **Yes.** Last-wins could hide `newerVersion`. |
