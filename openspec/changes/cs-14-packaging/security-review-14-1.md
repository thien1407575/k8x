# CS-14 slice 14-1 — Zone A security review

Reviewer: security-reviewer (Opus). Diff `996a612..b77351c` (`.github/workflows/build-check.yml`, EVD-3, tasks.md).
Acceptance tests unchanged since 77867db; packaging tests 25/25.

**Verdict: APPROVE.** No Critical/High/Medium findings.

## Checked OK
- Triggers: `pull_request` (paths) + `push` to `main` only; no `pull_request_target`/`workflow_run`/secrets/artifacts.
- `permissions: contents: read` (top level, no override); `persist-credentials: false`; concurrency cancel-in-progress.
- All 5 `uses:` byte-identical to `ci.yml` SHAs; no new actions.
- No `${{ github.event.* }}` in `run:`; matrix bundles passed via env and quoted.
- rust-cache `save-if` main only (also protects cached `cargo-tauri`); pnpm `--frozen-lockfile`.
- `cargo install tauri-cli --version =2.12.4 --locked` (Q3) — exact pin, crates.io + lockfile checksums.
- apt from the Ubuntu archive only.
- Bundler downloads (tauri-bundler =2.10.4, the exact version tauri-cli 2.12.4 builds): WiX SHA-256 and NSIS SHA-1
  verified; linuxdeploy (pinned commit, no hash), AppRun and the `continuous` appimage plugin unverified ⇒
  `appimage` excluded from build-check (`--bundles` overrides config targets). deb/rpm/app/dmg download nothing.

## Low
- L1 EVD-3 called the 2.10.4 source a stand-in. **Fixed by the spec owner**: tauri-cli 2.12.4 pins =2.10.4.
- L2 No `timeout-minutes`. **Fixed by the spec owner**: `timeout-minutes: 60` on `build-check`.
- L3 14-1 DoD ticked before this review existed. Resolved by this file.

## Info / residual
- I1 WebView2 bootstrapper/offline installer downloads are unverified but only used for `webviewInstallMode`
  `embedBootstrapper`/`offlineInstaller`; the default (`downloadBootstrapper`) downloads nothing at build time.
  Changing `webviewInstallMode` is a Zone A change and needs re-audit (follow-up: pin test).
- I2 A local `cargo tauri build` on Linux without `--bundles` still builds AppImage (release-time risk, CS-14b).
- I3 `windows-latest` floats; reproducibility only.
