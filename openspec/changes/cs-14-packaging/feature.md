# cs-14-packaging — Feature description

- Surfaces: CLI/build tooling only (no `ui/` change; no new IPC command)
- Depends on: none stacked (builds on the existing `crates/k8x-app` Tauri shell; 14-1 depends on 14-0 only for icons)
- Source of truth: `proposal.md`, `design.md` (§3 frozen values), `specs/packaging/spec.md`,
  `tasks.md`; tests: `crates/k8x-core/tests/packaging.rs` (read-only, Zone B)
- `ui-ux.md`: **N/A** — this change touches no file under `ui/` (`proposal.md` "What Changes", `tasks.md` "Before any code").
- Defaults for design.md §8 Q1–Q10 apply (no maintainer answer on file).

## 1. Goal

A maintainer can produce native installers for k8x on Windows, macOS and Linux from the repo, with a real app icon
(generated from one committed SVG), a stable bundle identity and explicit installer formats, and CI proves on all three
OS that a debug bundle still builds on every relevant PR. Nothing is signed, published or auto-updated by this change.

## 2. Users & entry points

- Who: k8x maintainer / developer; CI (GitHub Actions). End users receive installers in a later release change.
  No AI-agent (MCP) surface.
- Entry points (all outside the running app):
  - `just icons` — regenerate icons from `crates/k8x-app/icons/source/k8x.svg` (design.md §4.1).
  - `just bundle` — host-OS release bundle: `cd crates/k8x-app && cargo tauri build -- --locked` (design.md §4.2). Local only.
  - `.github/workflows/build-check.yml` — runs on `pull_request` (path-filtered) and `push` to `main` (design.md §3.4).
  - `cargo nextest run -p k8x-core -E 'binary(packaging)'` — acceptance tests.

## 3. Behaviour (numbered, testable)

### Identity and installer formats (slice 14-0, `tauri.conf.json`)

B1. Given `tauri.conf.json`, then `productName` is `k8x` and `identifier` is exactly `dev.k8x.desktop` (never ending in `.app`; Q1).
    → test: `bundle_identifier_is_frozen_and_not_dot_app`
B2. Given `bundle.targets`, then it is an explicit list drawn only from `nsis`, `msi`, `app`, `dmg`, `deb`, `rpm`, `appimage` (never `"all"`; Q2):
    Windows → `nsis` + `msi`; macOS → `app` + `dmg`; Linux → `deb` + `rpm` + `appimage`.
    → test: `bundle_targets_are_explicit_installer_formats`
B3. Given the macOS bundle, then `bundle.macOS.minimumSystemVersion` is `11.0` (Q4).
    → test: `bundle_macos_minimum_system_version_is_11`
B4. Given the bundle metadata, then `bundle.license` is `Apache-2.0` (DECISIONS #2), `bundle.category` is `DeveloperTool`, `shortDescription` is `Kubernetes IDE`.
    → test: `bundle_license_is_apache_2` (license only); `category` / `shortDescription`: manual: EVD-cs-14-packaging-1 (conf diff recorded)
B5. Given `bundle.icon`, then it lists exactly `icons/32x32.png`, `icons/128x128.png`, `icons/128x128@2x.png`, `icons/icon.icns`, `icons/icon.ico`.
    → test: `bundle_icon_list_is_exact`
B6. Given a host OS where some `bundle.targets` do not apply, then the first build shows whether the CLI ignores or rejects them; if rejected the implementer stops and asks the planner (design.md §3.1 fallback, §4.3-2).
    → manual: EVD-cs-14-packaging-1
B7. Given a Windows machine, when `cargo tauri build --debug --bundles nsis -- --locked` runs in `crates/k8x-app`, then an NSIS installer is produced (installing it is not required).
    → manual: EVD-cs-14-packaging-1

### Icon set (slice 14-0, `crates/k8x-app/icons/`)

B8. Given the repo, then `icons/source/k8x.svg` exists, is ≤ 64 KiB, has a `viewBox`, and is inert: no script element, `foreignObject`, embedded image, `<style`, `on*=` attributes, `javascript:`, `data:`, DOCTYPE/ENTITY, `@import`; every `href=`/`url(` is a local `#id`; the word "kubernetes" does not appear (design.md §3.3).
    → test: `app_icon_svg_source_exists_and_is_inert`
B9. Given `32x32.png`, `128x128.png`, `128x128@2x.png` and `icon.png`, then each is a PNG whose pixel size equals the size in its name (`@2x` = 256 px; `icon.png` = 512 px).
    → test: `png_icons_exist_with_the_size_in_their_name`
B10. Given `icon.ico`, then it contains several sizes including 256 px (design.md §3.3 target set: 16/24/32/48/64/256).
    → test: `ico_contains_multiple_sizes_including_256`
B11. Given `icon.icns`, then it is present and well-formed (so the macOS `.app` has an icon).
    → test: `icns_is_present_and_well_formed`
B12. Given `icons/`, then it contains only the desktop set (`source/k8x.svg`, the three named PNGs, `icon.png` 512 px, `icon.ico`, `icon.icns`); the `android/`, `ios/`, `Square*Logo.png`, `StoreLogo.png`, `64x64.png` outputs of `cargo tauri icon` are deleted before commit.
    → test: `icons_dir_contains_only_the_desktop_set` (pin)
B13. Given the pinned CLI, when icons are regenerated, then the outputs (SVG accepted, ICO sizes, `@2x` = 256 px, `icon.png` = 512 px, valid ICNS, which PNG becomes the default window icon) are observed and recorded; if the CLI emits something different the implementer stops and asks. Icons are never hand-edited or post-processed.
    → manual: EVD-cs-14-packaging-1

### Icon concept (artwork rules; the concrete shape is reviewed at the design gate and in security review, Q9)

B14. Given the SVG, then the artwork is a simple geometric **monogram** (the letter "k" built from plain shapes — e.g. a vertical bar plus two angled strokes — on a rounded-square tile), drawn with paths/shapes only (no text element, since fonts do not rasterize reliably; design.md §3.3).
    → partly test-enforced (B8); shape/legibility: manual: EVD-cs-14-packaging-2 (rendered preview; **deferred pre-demo**, DECISIONS #32)
B15. Given the artwork, then it must **not** resemble the Kubernetes helm-wheel (no 7-spoke wheel, heptagon or ship's-helm motif; CNCF trademark policy, PLAN §9) and must not use the Kubernetes name.
    → name ban: B8 test; shape: manual: EVD-cs-14-packaging-2 + `security-review-14-0.md`
B16. Given the artwork, then it stays readable at 16 px, 32 px and 256 px and on both light and dark backgrounds (solid high-contrast fill, no hairlines or fine detail that vanish at 16 px; the tile edge defines the silhouette on either background).
    → manual: EVD-cs-14-packaging-2 (deferred pre-demo)
B17. Given a maintainer who replaces `k8x.svg` and runs `just icons`, then the six desktop files are regenerated and no mobile/Store icon files remain (spec scenario "Regenerating the icons"; Q9).
    → manual: EVD-cs-14-packaging-1

### Security posture unchanged by packaging (pins — green today, must stay green)

B18. Given the packaging edits, then the CSP string equals the frozen one, `app.security` has no dangerous keys, `withGlobalTauri` is off, there is exactly one window `main` with no `devtools` flag and no remote `url`, capabilities stay `default` / `["main"]` / `["core:default"]`, the `tauri` crate has no `devtools` feature, `k8x-app/src` never mentions `devtools`, `[profile.release]` stays hardened, and `conf.version` is absent or equals the workspace version.
    → tests: `csp_is_frozen`, `security_block_has_no_dangerous_keys`, `with_global_tauri_is_off`, `single_main_window_without_devtools_or_remote_url`, `capabilities_are_unchanged`, `tauri_crate_has_no_devtools_feature`, `release_profile_is_hardened`, `conf_version_is_absent_or_matches_workspace`
B19. Given `tauri.conf.json`, then it configures no updater, no plugin settings and no signing field (certificate thumbprint, sign command, signing identity, entitlements, `createUpdaterArtifacts`).
    → test: `no_updater_and_no_signing_config`
B20. Given a release bundle, then DevTools cannot be opened and `window.__TAURI__` is undefined (spec scenario "Release build has no DevTools"). Config-level guarantees are B18; the runtime check on an installed build has no automated test.
    → manual: EVD-cs-14-packaging-2 (deferred pre-demo, DECISIONS #32)

### CI `build-check` (slice 14-1, `.github/workflows/build-check.yml`)

B21. Given the workflow, then the matrix covers `windows-latest` (`nsis,msi`), `macos-14` arm64 (`app,dmg`), `ubuntu-22.04` (`deb,rpm,appimage`) with `fail-fast: false`, and each job runs `cargo tauri build --debug --bundles "$BUNDLES" -- --locked` in `crates/k8x-app` (Q5; sketch in design.md §3.4).
    → test: `build_check_matrix_covers_three_os`
B22. Given the workflow, then it has one top-level `permissions: contents: read`, no `: write` / `write-all` / `read-all`, no `secrets.`, no `pull_request_target` / `workflow_run`, no `github.head_ref` / `${{ github.event`, no artifact upload/download and no direct `actions/cache`; every checkout sets `persist-credentials: false`; matrix values reach `run:` only through `env:`.
    → test: `build_check_is_least_privilege`
B23. Given the workflow, then every `uses:` is one of checkout, rust-toolchain, rust-cache, install-action, pnpm/action-setup, setup-node, each with the exact 40-hex SHA used in `ci.yml`; no `tauri-apps/tauri-action`.
    → tests: `build_check_reuses_vetted_action_pins`; across all workflows: `all_workflows_pin_actions_by_sha_and_avoid_pull_request_target` (pin)
B24. Given the workflow, then `tauri-cli` is installed at an exact `2.x.y` version (default: latest 2.12.x at implementation time, Q3), `@tauri-apps/cli` is not used, and the build uses `--debug` and `--locked` / `--frozen-lockfile`.
    → test: `build_check_installs_pinned_tauri_cli`
B25. Given a run on a pull request, then the Rust cache is restored but not saved; only runs on `main` save it (`save-if: ${{ github.ref == 'refs/heads/main' }}`).
    → test: `build_check_cache_is_written_only_from_main`
B26. Given a PR that breaks compilation on Windows, then the `build-check (windows-latest)` job fails while the token stays read-only (spec scenario).
    → manual: EVD-cs-14-packaging-3 (CI run links; `pending (needs push)` — agents never push)

Coverage cross-check (all 25 tests in design.md §5): B1 identifier · B2 targets · B3 macOS min · B4 license · B5 icon list · B8 svg · B9 png ·
B10 ico · B11 icns · B12 icons dir · B18 (8 pins) · B19 no_updater · B21–B25 (5 `build_check_*`) · B23 workflow-pins pin.

## 4. Flows

Maintainer, icons (14-0): edit `icons/source/k8x.svg` → install pinned `tauri-cli` into a scratch `--root` with its own
target dir (design.md §4.1; never global, never committed) → `just icons` → delete non-desktop outputs (B12) → run the
packaging tests → commit SVG + six files.

Maintainer, local bundle: `just bundle` (release profile, host-OS formats only). Alternative: first build fails on the
`beforeBuildCommand` cwd → switch to the object form `{script, cwd}` (design.md §4.3-1; `frontendDist`/`devUrl` unchanged).
Bundler tool download failure (WiX/NSIS/linuxdeploy) → retry and note in evidence.

CI: PR (path-filtered) or push to `main` → three OS jobs in parallel → install tauri-cli at the pinned version →
`pnpm -C ui install --frozen-lockfile` → `cargo tauri build --debug`. A failing OS fails only its own job
(`fail-fast: false`). A newer push to the same ref cancels the superseded run (`concurrency`). `build-check` is
**not** a required check yet (Q6).

## 5. States & data

| State | Trigger | What the user sees | Exit code / IPC error |
|---|---|---|---|
| ok (local) | `just bundle` / `cargo tauri build` | installer files under the target `bundle/` dir (not committed) | exit 0 |
| ok (CI) | PR / push | green `build-check (<os>)` jobs; no artifacts uploaded (Q7) | job success |
| error: tool missing | `cargo tauri` absent | cargo "no such command" (`just icons` prints the expected pinned version) | non-zero |
| error: icon source invalid | SVG violates B8 | `packaging` test failure | nextest non-zero |
| error: build break | compile/bundle failure on one OS | that job red, others continue | job failure |
| loading / empty | n/a | no in-app state, no IPC | — |

## 6. Errors & messages

No new user-facing strings in the app. Messages come from cargo, tauri-cli and the test harness. `just icons` prints
the pinned tauri-cli version it expects (design.md §4.1). The change handles no secrets, so there is nothing to echo (B19, B22).

## 7. Security & privacy notes

Zones: `tauri.conf.json` and `.github/*` are Zone A (Claude only, `security-reviewer` mandatory per slice); `icons/*`
and `justfile` Zone C; `packaging.rs` Zone B (design.md header). Threats and controls: design.md §6. Specific to this
feature: inert SVG as the only rasterizer input (B8); no CSP/capability/window weakening (B18); no signing material,
secrets, `pull_request_target` or artifact upload (B19, B22); vetted action SHAs only (B23); main-only cache writes
(B25); exact tool version (B24). Debug `build-check` binaries include DevTools (Tauri default) and are never
distributed (design.md §6 residual). The identifier change only moves the WebView data directory; k8x settings use a
fixed `k8x` dir (Q1, proposal Impact).

## 8. Out of scope

Code signing (Authenticode / Developer ID), notarization, updater and ed25519 manifests, release workflow (tag `v*`,
SBOM, provenance, artifact upload), macOS universal / x86_64, Flatpak, ARM64, `@tauri-apps/cli`, `tauri-action`,
`sccache`, new crates / npm packages / GitHub Actions, `bundle.publisher` / `copyright` / `homepage` (Q10), making
`build-check` a required check (Q6), any `ui/` change, any edit to CSP / capabilities / windows (design.md §3.2).

## 9. Spec conflicts / open questions

1. **PLAN §10 glibc floor**: PLAN says 2.31; design.md Q4 sets Ubuntu 22.04 = 2.35. Design says PLAN is updated at merge (`tasks.md` spec-owner follow-ups). Docs stay inconsistent until then; not a blocker.
2. **B14–B16, B20** (icon shape/legibility, runtime DevTools / `window.__TAURI__`) have no automated test; they rely on config pins plus deferred EVD-cs-14-packaging-2. Confirm acceptable for approval (DECISIONS #32).
3. **`icon.png` (512)** stays on disk but is not in `bundle.icon`; which PNG becomes the default window icon is unverified (design.md §3.3, §4.3-5). Result to be recorded; may need a planner follow-up.
4. **`bundle.category` / `shortDescription`** appear in design.md §3.1 but no test pins them (B4).
5. **Non-host `bundle.targets`** may be rejected by the pinned CLI (B6); the fallback (platform conf files) needs a planner-extended test before use.
