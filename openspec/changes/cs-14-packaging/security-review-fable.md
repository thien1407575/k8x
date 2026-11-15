# CS-14 — Independent Zone A re-review (Claude Fable 5.2)

Reviewer: security-reviewer (Claude Fable 5.2, DECISIONS #41) — independent re-review of slices 14-0 and 14-1
after the Opus reviews (`security-review-14-0.md`, `security-review-14-1.md`). Recorded verbatim (summary as
delivered). Follow-ups are specified in `openspec/changes/cs-za-hardening/` (slice `za-14`).

**Verdict: APPROVE** (no Critical/High).

## Findings

- **M1** Tauri merges `tauri.{windows,linux,macos}.conf.json` over the base config (tauri-utils-2.10.2
  parse.rs:54-56,180-185); those files are Zone C and unpinned, so a Zone C edit could null the CSP with all tests
  green; same class `build.rs`, `Cargo.toml`, justfile `--config`.
- **M2** appimage frozen in config; tauri-bundler 2.10.4 linuxdeploy.rs:213-215,224-226,252-254 downloads AppRun
  (tag apprun-old), linuxdeploy (tag linuxdeploy-07333c6, mutable release tag, not a commit) and
  linuxdeploy-plugin-appimage (`continuous`) with no hash and executes them; `just bundle` on Linux runs them on dev
  machines; CI exclusion is prose only.
- **L1** tauri-cli pin test accepts any 2.x, `--git/--registry`, OR logic, install-action prebuilt.
- **L2** lockfile OR.
- **L3** `secrets['X']`, `secrets: inherit`, `github.event` without space, job-level permissions, triggers unpinned,
  flow-style uses.
- **L4** single rust-cache check.
- **L5** unpinned conf fields (before*Command, devUrl, additionalBrowserArgs, proxyUrl, macOSPrivateApi, resources,
  externalBin, nsis installerHooks, wix, deb/rpm scripts).
- **L6** justfile does not enforce CLI version.

## Info
- NSIS SHA-1; `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR` env; paths filter misses `.cargo/config.toml`; cold PR cache vs
  60 min timeout; CSP lacks base-uri/form-action/object-src (pre-existing).

## Confirmed safe
- triggers/permissions/SHAs/no injection; cache save main-only, no main-scoped workflow runs PR code; pnpm frozen +
  onlyBuiltDependencies; tauri-cli =2.12.4 --locked → bundler =2.10.4; WiX SHA-256, NSIS SHA-1 verified;
  deb/rpm/app/dmg no downloads; WebView2 default downloads nothing; identifier change no data effect; icons inert;
  justfile deletion scoped.

## Disagreements with the Opus reviews
- linuxdeploy is a mutable tag not a pinned commit; AppImage local risk is Medium not Info; tests do not pin what
  they claim (M1, L1–L4); packaging.rs is Zone B.
