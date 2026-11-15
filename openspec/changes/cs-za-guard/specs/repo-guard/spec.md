## ADDED Requirements

### Requirement: Zone guard classifies renames and case variants
`scripts/ci/zone-guard.sh` SHALL classify both the source and the destination path of every rename, and SHALL match
paths against `zones.toml` globs without regard to letter case. A branch named `ai/oc/*` whose diff touches any Zone A
path SHALL fail. `scripts/ci/test-integrity.sh` SHALL report a test file that is renamed out of a test location, or
whose test directory differs only in case, as a deleted test.

#### Scenario: Zone A file renamed to a Zone C path
- **WHEN** an `ai/oc/*` branch runs `git mv crates/k8x-config/src/settings.rs docs/settings.rs`
- **THEN** zone-guard lists `crates/k8x-config/src/settings.rs` as Zone A and exits 1

#### Scenario: Case-variant Cargo config
- **WHEN** an `ai/oc/*` branch adds `.CARGO/config.toml` or `crates/k8x-app/TAURI.WINDOWS.CONF.JSON`
- **THEN** zone-guard lists the path as Zone A and exits 1

#### Scenario: Test renamed away
- **WHEN** a branch renames `crates/x/tests/a.rs` to `docs/a.txt`
- **THEN** test-integrity reports `test bị xoá: crates/x/tests/a.rs` and exits 1 without `integrity-ack`

### Requirement: Guard inputs are Zone A
`zones.toml` `[zone_a]` and `.github/CODEOWNERS` SHALL cover `crates/k8x-app/Info.plist`,
`crates/k8x-app/permissions/*`, `crates/k8x-app/.taurignore`, `justfile`, `crates/k8x-core/tests/packaging.rs` and
`crates/k8x-core/tests/guard_scripts.rs`. The top-level entries of `crates/k8x-app` SHALL be exactly `Cargo.toml`,
`build.rs`, `capabilities`, `gen`, `icons`, `src` and `tauri.conf.json`.

#### Scenario: A new Tauri input appears
- **WHEN** a change adds `crates/k8x-app/Info.plist`
- **THEN** zone-guard classifies it Zone A and the packaging pins fail until a reviewed Zone A change updates them

### Requirement: Token-based build pins
Build scripts (justfile, workflows, `build.rs`, root `.cargo/config[.toml]`) SHALL NOT pass a `-c…` or `--config…`
token on a Tauri line, and SHALL NOT name `TAURI_CONFIG`, `TAURI_APP_PATH`, `TAURI_FRONTEND_PATH`,
`TAURI_CLI_CONFIG_DEPTH` or `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` in any case. Every Tauri build line SHALL be
single-spaced. Every justfile `cargo install` SHALL use `--locked` and crates.io only. The app manifest SHALL NOT set
`package.build` in any TOML spelling. `tauri::generate_context!` SHALL be called with no argument.

#### Scenario: Irregular spacing hides a build
- **WHEN** the justfile runs `cargo  tauri build`
- **THEN** the packaging pins fail

### Requirement: Overlay base directory is drive-letter only on Windows
On Windows, the overlay base directory SHALL be derived from `%LOCALAPPDATA%` only when its first component is a
drive-letter prefix (`C:\`, `\\?\C:\`). UNC, `\\?\UNC\`, device and other verbatim prefixes SHALL be refused before
any file-system access.

#### Scenario: LOCALAPPDATA on an SMB share
- **WHEN** `%LOCALAPPDATA%` is `\\server\share\AppData\Local`
- **THEN** no overlay base directory is returned and no network access happens
