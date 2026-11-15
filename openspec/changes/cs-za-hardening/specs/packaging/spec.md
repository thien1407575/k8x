## MODIFIED Requirements

### Requirement: Explicit, unsigned bundle configuration
`tauri.conf.json` SHALL use the bundle identifier `dev.k8x.desktop` and list exactly the five Tauri desktop icons in
`bundle.icon`. It SHALL list the installer formats explicitly in `bundle.targets`, using only `nsis`, `msi`, `app`,
`dmg`, `deb` and `rpm`. `appimage` is excluded until the tauri-bundler linuxdeploy, AppRun and plugin-appimage
downloads are hash-verified. The file SHALL require macOS 11.0 or newer and declare the `Apache-2.0` license. It SHALL
NOT configure an updater, plugin settings, or any code-signing field. Only allowlisted keys SHALL appear under the
root, `app`, `app.windows[0]`, `bundle`, `bundle.windows`, `bundle.linux` and `bundle.macOS`. `build.*` SHALL equal
the frozen dev/build commands, dev URL and frontend path.

#### Scenario: macOS bundle has an icon
- **WHEN** `cargo tauri build --bundles app` runs on macOS
- **THEN** the `.app` bundle uses `icon.icns` and declares a minimum system version of 11.0

#### Scenario: AppImage is not built
- **WHEN** any repository recipe or workflow runs `cargo tauri build`
- **THEN** it passes `--bundles` with values drawn only from `nsis`, `msi`, `app`, `dmg`, `deb`, `rpm`, and no
  AppImage tooling is downloaded

#### Scenario: An unreviewed config field is added
- **WHEN** a change adds `bundle.resources`, `bundle.externalBin`, `bundle.windows.nsis`, `bundle.linux.deb`,
  `app.windows[0].additionalBrowserArgs`, or edits `build.devUrl`
- **THEN** the packaging acceptance tests fail until a Zone A change updates the allowlist

## ADDED Requirements

### Requirement: Single source of Tauri configuration
`crates/k8x-app/tauri.conf.json` SHALL be the only Tauri configuration input. `crates/k8x-app` SHALL NOT contain
platform or alternate config files (`tauri.<platform>.conf.json[5]`, `tauri.conf.json5`, `Tauri*.toml`), matched
case-insensitively. Recipes and workflows SHALL NOT pass `--config`/`-c` on a Tauri line, and SHALL NOT set
`TAURI_CONFIG` or `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR`.

#### Scenario: A platform override would weaken the CSP
- **WHEN** a change adds `crates/k8x-app/tauri.windows.conf.json`
- **THEN** the packaging acceptance tests fail

### Requirement: Protected Tauri build inputs
The app build script SHALL stay the stock `tauri_build::build()`, and the app manifest SHALL NOT redirect `build =`.
`zones.toml` SHALL list `crates/k8x-app/tauri*`, `crates/k8x-app/Tauri*`, `crates/k8x-app/build.rs`,
`crates/k8x-app/Cargo.toml`, `.cargo/*` and `*/.cargo/*` as Zone A, and `.github/CODEOWNERS` SHALL list the same paths.

#### Scenario: Override file is protected
- **WHEN** a cheap-model branch adds `crates/k8x-app/tauri.linux.conf.json` or `crates/.cargo/config.toml`
- **THEN** zone-guard rejects it as a Zone A edit

### Requirement: Pinned Tauri CLI in every build path
The CI build-check SHALL install tauri-cli only with `cargo install tauri-cli --version =2.12.4 --locked` from
crates.io. That means no `--git`/`--registry`/`--index`/`--path`/`--branch`/`--tag`/`--rev`, no binstall and no
install-action. Every workflow `cargo install` SHALL be exact-versioned and `--locked`. The `just icons` and
`just bundle` recipes SHALL fail before running the CLI unless `cargo tauri --version` prints exactly
`tauri-cli 2.12.4`.

#### Scenario: Wrong CLI on a developer machine
- **WHEN** a developer runs `just bundle` with a different tauri-cli version on PATH
- **THEN** the recipe fails at the version check and nothing is built

### Requirement: Least-privilege build-check workflow (exact)
`build-check.yml` SHALL trigger only on `pull_request` (path filter only) and on `push` to `main`. It SHALL declare
exactly one top-level `permissions:` block containing only `contents: read`. It SHALL contain no reference to
`secrets` or `github.event`. Every rust-cache step SHALL save only from `main`. Every `uses:` line in every workflow
SHALL be in block form `uses: owner/repo[/path]@<40-hex SHA>`, optionally followed by a comment.

#### Scenario: Job-level permission escalation
- **WHEN** a change adds a job-level `permissions:` block or `secrets: inherit`
- **THEN** the packaging acceptance tests fail
