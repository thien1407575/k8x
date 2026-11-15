# cs-14-packaging — Packaging 3 OS (real icons, tauri build, CI build-check)

- Zone: **A** (`crates/k8x-app/tauri.conf.json`, `.github/*` per `zones.toml`). `crates/k8x-app/icons/*` is
  **Zone C by `zones.toml`** (unlisted) but is reviewed with the Zone A conf in slice 14-0. `justfile` is Zone C.
  The acceptance test `crates/k8x-core/tests/packaging.rs` is **Zone B** (`crates/k8x-core/*`), planner-owned.
- Implementer: **claude/sonnet** (`implementer` subagent) for both slices — assigned here per `docs/agent/03-security.md`
  ("Sonnet only if design.md assigns it"). Claude `security-reviewer` **mandatory** before merging each slice.
- New dependencies: **NONE** (no crate, no npm package, no new GitHub Action). New **tool outside the repo**:
  `tauri-cli` at an exact version (§6 Q3) — installed into a scratch root locally and via the already-vetted
  `taiki-e/install-action` in CI. Not added to `Cargo.toml`/`package.json`/lockfiles.
- UI: **none** ⇒ no `ui-ux.md`. Design gate (DECISIONS #28) still applies — `feature.md` (packaging behaviour + icon
  concept) + `design-review.md` before 14-0 code.

## 1. Context

PLAN §10 (cross-platform & release), DEV-WORKFLOW §6.2 job `build-check`, DECISIONS #2 (Apache-2.0), #32 (EVD GUI
deferred pre-demo), #36 (UI icons: SVG, no glyph, no icon library — the SVG-sourced app icon is a new CS-14 decision built on that principle). Nothing in the repo has ever run `tauri build`:
`just gen-types` uses `cargo run`, which skips `beforeBuildCommand` and bundling. Current state: placeholder icons
(`icon.ico` holds one 32×32 image, no `.icns`), identifier `dev.k8x.app`, `bundle.targets: "all"`, no
`minimumSystemVersion`, no license, CI builds only Linux via cargo. `@tauri-apps/api` resolves to 2.12.4 vs `tauri`
2.12.5 (major.minor match — the tauri-cli version check passes).

## 2. Slices

| Slice | Content | Zone | Implementer | Branch |
|---|---|---|---|---|
| **14-0** | SVG source + generated desktop icon set; `tauri.conf.json` bundle fields; `just icons` / `just bundle`; local `cargo tauri build` smoke on Windows | A | claude/sonnet | `ai/cc/cs-14-packaging` (stacked) |
| **14-1** | `.github/workflows/build-check.yml` (3-OS matrix) | A | claude/sonnet | same branch, after 14-0 green |

14-1 depends on 14-0 only for the icons (macOS `.app` needs `.icns`). Order: `[red]` (this commit) → design gate →
14-0 `[green]` + security review → 14-1 `[green]` + security review → spec-owner follow-ups.

## 3. Frozen interfaces / values

No Rust/TS API. The frozen surface is configuration — pinned by `crates/k8x-core/tests/packaging.rs`.

### 3.1 `tauri.conf.json` target state (14-0)

```jsonc
{
  "productName": "k8x",
  "version": "0.1.0",                 // absent OR equal to [workspace.package].version
  "identifier": "dev.k8x.desktop",    // Q1 — was dev.k8x.app (".app" clashes with the macOS bundle extension)
  "build": { /* beforeBuildCommand/beforeDevCommand MAY be fixed (cwd) — see §4.3; frontendDist stays local */ },
  "app": {
    "windows": [ /* UNCHANGED: one window, label "main", no devtools, no url */ ],
    "security": { "csp": "<UNCHANGED — FROZEN_CSP in the test>" }
    // withGlobalTauri: absent (false). No devCsp / assetProtocol / dangerous* / pattern / capabilities.
  },
  "bundle": {
    "active": true,
    "targets": ["nsis", "msi", "app", "dmg", "deb", "rpm", "appimage"],   // Q2; explicit, never "all"
    "category": "DeveloperTool",
    "shortDescription": "Kubernetes IDE",
    "longDescription": "<unchanged>",
    "license": "Apache-2.0",
    "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"],
    "macOS": { "minimumSystemVersion": "11.0" }                            // Q4
    // NO: createUpdaterArtifacts, windows.{certificateThumbprint,signCommand,digestAlgorithm,timestampUrl},
    //     macOS.{signingIdentity,providerShortName,entitlements}, plugins.*, webviewInstallMode other than default.
  }
}
```

If the pinned tauri-cli rejects targets that do not apply to the host OS (verify on first build, §4.3), the
fallback is platform files `tauri.windows.conf.json` / `tauri.macos.conf.json` / `tauri.linux.conf.json` that set
only `bundle.targets` — the implementer **stops and asks** the planner first (the test reads only
`tauri.conf.json`; the planner extends it).

### 3.2 Unchanged (pins — green today, must stay green)

- CSP string; `app.security` keys ⊆ {`csp`, `freezePrototype`(true only)}; `withGlobalTauri` off.
- One window `main`, no `devtools`, no remote `url`; `frontendDist` is a local path.
- `capabilities/` holds only `default.json` = `{identifier: "default", windows: ["main"], permissions: ["core:default"]}`.
- `tauri` dependency lines (workspace + k8x-app) have no `devtools` feature; `crates/k8x-app/src/**` never mentions
  `devtools`. (Debug builds have DevTools by Tauri default — acceptable for `build-check`; release has none.)
- `[profile.release]`: `panic = "abort"`, `strip = true`, `codegen-units = 1`, `lto` set, no `debug`.
- Every workflow: actions pinned by 40-hex SHA, no `pull_request_target`.

### 3.3 Icon set (14-0)

`crates/k8x-app/icons/` contains exactly: `source/k8x.svg`, `32x32.png`, `128x128.png`, `128x128@2x.png` (256),
`icon.png` (512 — the standard `tauri icon` output, kept on disk, not in `bundle.icon`; whether Tauri codegen uses
it or the first PNG of `bundle.icon` as the default window icon is verified in §4.3-5), `icon.ico`
(≥ 16/24/32/48/64/256), `icon.icns`. `cargo tauri icon` also emits `android/`, `ios/`, `Square*Logo.png`,
`StoreLogo.png`, `64x64.png` — **delete them before committing**.

SVG rules (test-enforced): ≤ 64 KiB, has `viewBox`, no `<script`, `foreignObject`, `<image`, `<style`, `on*=`
attributes, `javascript:`, `data:`, `<!DOCTYPE`/`<!ENTITY`, `@import`; every `href=` / `url(` is a local `#id`;
no "kubernetes" text. Design (from `feature.md`, approved at the gate): simple geometric monogram, readable at
16 px, works on light and dark backgrounds; **must not** resemble the Kubernetes helm-wheel logo (CNCF trademark
policy, PLAN §9). Plain paths/shapes only (no text elements — fonts would not rasterize reliably).

### 3.4 `build-check.yml` (14-1)

Reference sketch (validated against the tests during planning; implementer may refine within the test rules):

```yaml
name: build-check
on:
  pull_request:
    paths: ["crates/**", "ui/**", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ".github/workflows/build-check.yml"]
  push:
    branches: [main]
permissions:
  contents: read
concurrency:
  group: build-check-${{ github.ref }}
  cancel-in-progress: true
jobs:
  build-check:
    strategy:
      fail-fast: false
      matrix:
        include:
          - { os: windows-latest, bundles: "nsis,msi" }
          - { os: macos-14,       bundles: "app,dmg" }
          - { os: ubuntu-22.04,   bundles: "deb,rpm,appimage" }
    runs-on: ${{ matrix.os }}
    steps:
      - actions/checkout (ci.yml SHA, persist-credentials: false)
      - dtolnay/rust-toolchain (ci.yml SHA)
      - Swatinem/rust-cache (ci.yml SHA, save-if: ${{ github.ref == 'refs/heads/main' }})
      - taiki-e/install-action (ci.yml SHA, tool: tauri-cli@<exact 2.12.x>)   # Q3
      - pnpm/action-setup + actions/setup-node (ci.yml SHAs, cache: pnpm)
      - Linux only: apt-get install the same WebKitGTK packages as ci.yml (+ whatever bundling needs, e.g. patchelf/file)
      - run: pnpm -C ui install --frozen-lockfile
      - working-directory: crates/k8x-app
        env: { BUNDLES: "${{ matrix.bundles }}" }     # matrix values only via env, never inline in run:
        run: cargo tauri build --debug --bundles "$BUNDLES" -- --locked
```

Test-enforced rules: one top-level `permissions:` with `contents: read`; no `: write`, `write-all`, `read-all`,
`secrets.`, `pull_request_target`, `workflow_run`, `github.head_ref`, `${{ github.event`; no
`upload-artifact`/`download-artifact`/`actions/cache@`; every `uses:` ∈ {checkout, rust-toolchain, rust-cache,
install-action, pnpm/action-setup, setup-node} **with the exact SHA used in `ci.yml`**; `persist-credentials: false`
on every checkout; tauri-cli at an exact `2.x.y` (`tauri-cli@2.x.y`, or `cargo install … --version =2.x.y --locked`);
no `@tauri-apps/cli`, no `tauri-apps/tauri-action`; `--debug`; `--locked` or `--frozen-lockfile`.

Not required by branch protection yet (Q6): `paths` filters leave skipped required checks "pending" forever; making
it required later means switching to the `detect`-job pattern of `ci.yml`.

## 4. Behaviour notes for the implementer

### 4.1 Generating icons (14-0)
```
cargo install tauri-cli --locked --version =<Q3 version> --root <scratch dir> --target-dir <scratch dir>/target
#   own target dir, deleted afterwards (disk C: is tight; do not reuse the shared CARGO_TARGET_DIR)
<scratch>/bin/cargo-tauri icon crates/k8x-app/icons/source/k8x.svg -o crates/k8x-app/icons
# delete android/ ios/ Square*Logo.png StoreLogo.png 64x64.png
```
`just icons` wraps the `icon` call (assumes `cargo tauri` on PATH; prints the pinned version it expects).
Never commit the scratch root; never install globally from an unpinned version.

### 4.2 `just bundle` (14-0, Zone C)
`bundle:` recipe → `cd crates/k8x-app && cargo tauri build -- --locked` (host-OS bundles; release profile). Local
only; not used by CI.

### 4.3 Verify on first build (record results in EVD-cs-14-packaging-1)
1. `beforeBuildCommand` cwd: Tauri v2 runs it relative to the config dir? If `pnpm -C ../../ui build` fails, use the
   object form `{ "script": "pnpm build", "cwd": "../../ui" }` (same for `beforeDevCommand`). `build.*` edits are
   allowed; `frontendDist`/`devUrl` values must not change.
2. Whether non-host targets in `bundle.targets` are ignored or rejected (§3.1 fallback).
3. Identifier warning gone; WiX (MSI) / NSIS / AppImage tooling downloads succeed (tauri-bundler fetches WiX, NSIS
   and linuxdeploy at build time — note which are hash-verified in the security review).
4. Windows local smoke: `cargo tauri build --debug --bundles nsis -- --locked` produces an installer; installing
   it is **not** required (EVD GUI deferred, DECISIONS #32).
5. Icon outputs of the pinned CLI — pinned by read-only tests from planner recall, never observed here: SVG input
   accepted; `icon.ico` sizes ⊇ {16, 24, 32, 48, 64, 256}; `128x128@2x.png` = 256 px; `icon.png` = 512 px; valid
   `icon.icns`; which PNG becomes the default window icon. If the CLI emits a different set, **stop and ask the
   planner** — never hand-craft or post-process icons to satisfy a test.

### 4.4 Out of scope
Code signing (Authenticode/Developer ID), notarization, updater + ed25519 manifest, release workflow (tag `v*`,
SBOM, provenance, artifact upload), macOS universal/x86_64, Flatpak, ARM64 (DECISIONS E), `@tauri-apps/cli`,
`tauri-action`, `sccache`.

## 5. Acceptance tests — `crates/k8x-core/tests/packaging.rs`

Placement: `k8x-app` has no test targets (tauri#14580); `k8x-core` already hosts k8x-app-related tests. The binary
uses only `std` + `serde_json` (no `k8x_app_lib` reference ⇒ does not link tauri); no manifest change. Files are read
via `CARGO_MANIFEST_DIR/../..`, CRLF normalized. PNG/ICO/ICNS headers parsed by hand; workflows checked as text
(comment lines ignored) — no YAML crate needed.

**RED (14 — must turn green):**
14-0: `app_icon_svg_source_exists_and_is_inert`, `png_icons_exist_with_the_size_in_their_name`,
`ico_contains_multiple_sizes_including_256`, `icns_is_present_and_well_formed`,
`bundle_identifier_is_frozen_and_not_dot_app`, `bundle_icon_list_is_exact`,
`bundle_targets_are_explicit_installer_formats`, `bundle_macos_minimum_system_version_is_11`,
`bundle_license_is_apache_2`.
14-1: `build_check_matrix_covers_three_os`, `build_check_is_least_privilege`, `build_check_reuses_vetted_action_pins`,
`build_check_installs_pinned_tauri_cli`, `build_check_cache_is_written_only_from_main`.

**PIN (11 — green today, must stay green):** `csp_is_frozen`, `security_block_has_no_dangerous_keys`,
`with_global_tauri_is_off`, `single_main_window_without_devtools_or_remote_url`, `no_updater_and_no_signing_config`,
`conf_version_is_absent_or_matches_workspace`, `capabilities_are_unchanged`, `tauri_crate_has_no_devtools_feature`,
`release_profile_is_hardened`, `all_workflows_pin_actions_by_sha_and_avoid_pull_request_target`,
`icons_dir_contains_only_the_desktop_set`.

The real installer build is verified by CI (`build-check`) and the local Windows smoke — not by unit tests.

## 6. Security acceptance — mini threat model

| Asset / boundary | Threat | Control (test / review) |
|---|---|---|
| Webview hardening in shipped binary | Packaging edit relaxes CSP, adds capability, enables `withGlobalTauri`/DevTools, remote URL | Pins §3.2 (CSP exact, capabilities exact, devtools absent, frontendDist local) |
| Update channel | Unsigned/unauthenticated updater added "while we're here" | `no_updater_and_no_signing_config`; updater = follow-up with ed25519 + maintainer |
| Signing material | Cert thumbprints / sign commands / secrets in repo or CI | No signing fields; `secrets.` banned in build-check; signing = maintainer follow-up |
| SVG source | Malicious SVG (script, external fetch, XXE/billion-laughs) processed by the icon rasterizer or later shown in UI | Inert-SVG test (§3.3); generated outputs are raster files reviewed by size/format |
| CI token | PR code runs with write token or `pull_request_target` context | `contents: read` only, no `: write`, no `pull_request_target`/`workflow_run`, `persist-credentials: false` |
| CI script injection | PR-controlled strings in `run:` | No `${{ github.event`/`head_ref`; matrix values via `env:` only |
| Supply chain (actions) | New/unpinned action, or SHA drift from vetted pin | Allow-list + same SHA as `ci.yml`; all workflows SHA-pinned |
| Supply chain (tools) | Unpinned tauri-cli / npm CLI; bundler downloads (WiX, NSIS, linuxdeploy) | Exact tauri-cli version (+`--locked`); no npm CLI; bundler downloads noted in review (§4.3-3); build-check outputs are never uploaded or distributed |
| Cache poisoning | PR writes a Rust cache later restored by `main` | `save-if` main-only; GitHub scopes PR caches to the PR ref; `actions/cache` direct use banned; no `pull_request_target` |
| Trademark | Kubernetes logo/name in icon | Test bans "kubernetes" in SVG; review checks the shape |

Residual: debug `build-check` binaries include DevTools (Tauri default for debug) — never distributed. Bundler
tool downloads at build time are only partly hash-verified upstream — acceptable for a non-publishing check job;
the release workflow (follow-up) must re-assess.

## 7. Evidence plan (docs/agent/04-evidence.md; DECISIONS #32)

- **EVD-cs-14-packaging-1** (14-0): log — `cargo nextest run -p k8x-core -E 'binary(packaging)'` (14-0 tests green),
  `cargo tauri build --debug --bundles nsis -- --locked` output on Windows (installer path + size), §4.3 findings,
  pinned tauri-cli version, list of generated-then-deleted icon files.
- **EVD-cs-14-packaging-2** (14-0): rendered icon preview (the 128@2x PNG committed is the evidence; plus a
  screenshot of the installed app's taskbar/dock icon) — **deferred (pre-demo)** per DECISIONS #32.
- **EVD-cs-14-packaging-3** (14-1): CI run links/logs of `build-check` on all three OS — exists only after the
  maintainer pushes the branch (agents never push); until then `pending (needs push)`.
- **EVD-cs-14-packaging-4/5**: security-review verdicts per slice (`security-review-14-0.md`, `security-review-14-1.md`).

## 8. Open questions for the maintainer (defaults apply if no answer)

| # | Question | Default (pinned by tests) |
|---|---|---|
| Q1 | Bundle identifier | `dev.k8x.desktop` (no `.app` suffix). Changing it later after a release orphans the WebView data dir only (settings/overlay use a fixed `k8x` dir). |
| Q2 | Installer formats | Windows `nsis` + `msi`; macOS `app` + `dmg`; Linux `deb` + `rpm` + `appimage` (PLAN §10). Flatpak later. |
| Q3 | tauri-cli as an out-of-repo tool | Allowed, exact version = latest `2.12.x` at implementation time (matches `tauri` 2.12.5 / `@tauri-apps/api` 2.12.4); installed locally into a scratch root, in CI via `taiki-e/install-action` (fallback `cargo install --locked --version =…` if install-action does not support it). Not a repo dependency. |
| Q4 | Minimum OS versions | macOS 11.0; Windows 10 x64 (WebView2 Evergreen, `downloadBootstrapper` default); Linux = glibc of Ubuntu 22.04 (**2.35**, not PLAN's 2.31 — 20.04 runners are gone) ⇒ PLAN §10 updated at merge. |
| Q5 | macOS architecture | arm64 native only (`macos-14` runner) in build-check; universal binary deferred to the release workflow. |
| Q6 | Make `build-check` a required check? | Not yet (paths filter); revisit after 2 weeks green (would switch to the `detect` pattern). |
| Q7 | Upload installers as CI artifacts? | No (would need `actions/upload-artifact` — a new action requiring approval). |
| Q8 | Signing / notarization / updater | Out of scope; follow-up change needing certificates + secrets managed by the maintainer (GitHub Environment `release`). |
| Q9 | Icon artwork | Claude-drawn geometric monogram per approved `feature.md`; maintainer may replace `k8x.svg` any time and rerun `just icons`. |
| Q10 | `bundle.publisher` / `copyright` / `homepage` | Unset (Tauri derives publisher from the identifier); set when the project has a public home. |

A changed answer to Q1/Q2/Q4 = the planner edits the pinned test first (implementers never edit it).
