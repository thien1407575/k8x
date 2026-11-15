## ADDED Requirements

### Requirement: SVG-sourced application icon set
The application icon SHALL be generated from one committed SVG source (`crates/k8x-app/icons/source/k8x.svg`).
The committed set SHALL contain only the desktop icons: `32x32.png`, `128x128.png`, `128x128@2x.png` (256 px),
`icon.png` (512 px), a multi-size `icon.ico` (at least 16, 24, 32, 48, 64 and 256 px) and a well-formed `icon.icns`.

#### Scenario: Regenerating the icons
- **WHEN** a maintainer edits `k8x.svg` and runs `just icons`
- **THEN** the six desktop files are regenerated from the SVG and no mobile or Store icon files are left in
  `crates/k8x-app/icons/`

### Requirement: Inert icon source
The SVG icon source SHALL contain no scripts, event-handler attributes, `foreignObject`, embedded raster images,
`<style>` elements, `data:` URIs, DOCTYPE/entities, or references other than local `#id` fragments, and SHALL NOT
use the Kubernetes name or logo.

#### Scenario: Unsafe SVG is rejected
- **WHEN** the SVG source contains a `<script>` element or an external `href`
- **THEN** the packaging acceptance tests fail

### Requirement: Explicit, unsigned bundle configuration
`tauri.conf.json` SHALL use the bundle identifier `dev.k8x.desktop`, list exactly the five Tauri desktop icons in
`bundle.icon`, list the installer formats explicitly in `bundle.targets` (only `nsis`, `msi`, `app`, `dmg`, `deb`,
`rpm`, `appimage`), require macOS 11.0 or newer, and declare the `Apache-2.0` license. It SHALL NOT configure an
updater, plugin settings, or any code-signing field in this change.

#### Scenario: macOS bundle has an icon
- **WHEN** `cargo tauri build --bundles app` runs on macOS
- **THEN** the `.app` bundle uses `icon.icns` and declares a minimum system version of 11.0

### Requirement: Packaging does not weaken the webview security posture
Packaging changes SHALL keep the CSP string, the single `main` window, the single `default` capability
(`core:default` only) and the release profile (`panic = "abort"`, `strip`, LTO, one codegen unit, no debug info)
unchanged. `withGlobalTauri` SHALL stay off; DevTools SHALL NOT be enabled in release builds (no `devtools`
window flag, no tauri `devtools` feature, no programmatic devtools call).

#### Scenario: Release build has no DevTools
- **WHEN** a release bundle is built from this configuration
- **THEN** the webview cannot open DevTools and `window.__TAURI__` is not defined

### Requirement: Cross-platform build check in CI
A `build-check` workflow SHALL build the app in debug mode with `tauri build` on Windows, macOS (arm64) and
Ubuntu 22.04 for pull requests that touch Rust, UI or lockfiles. The workflow SHALL run with
`permissions: contents: read`, never use `pull_request_target`, secrets, or artifact upload, only use actions
already pinned (same commit SHA) in `ci.yml`, install `tauri-cli` at an exact pinned version, check out without
persisted credentials, and only save the Rust cache from `main`.

#### Scenario: A PR breaks the Windows build
- **WHEN** a pull request introduces code that does not compile on Windows
- **THEN** the `build-check (windows-latest)` job fails while the PR token stays read-only
