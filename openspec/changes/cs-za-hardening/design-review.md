# cs-za-hardening — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: 53021e6

Reviewed `feature.md`, `design.md`, `tasks.md`, both spec deltas and the red tests/pins against the two Fable 5.2
re-reviews (`cs-14-packaging/security-review-fable.md`, `cs-07-settings/security-review-fable.md`). `ui-ux.md` = N/A.

## Rulings
- R1 AppImage removed from the frozen bundle set (7 → 6); the single `ALLOWED_BUNDLE_TARGETS` edit is a spec-owner
  ruling superseding cs-14 design-review R1. AppImage returns only via a Zone A change once linuxdeploy, AppRun and
  the appimage plugin downloads are hash-verified or mirrored.
- R2 Extra Zone A paths accepted: `crates/k8x-app/tauri*`, `crates/k8x-app/Tauri*`, `crates/k8x-app/build.rs`,
  `crates/k8x-app/Cargo.toml`, `.cargo/*`, `*/.cargo/*` (CODEOWNERS `.cargo/` at any depth).
- R3 Extra bans accepted: `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR*`, cargo-binstall, `--branch/--tag/--rev` on
  `cargo install`.
- R4 A duplicate `settingsVersion` is corrupt like any duplicated known key (defaults; next write backs up).
- R5 `feature.md` written by the planner instead of a designer: accepted for this change (no UI; behaviour is fully
  specified by the Fable findings and the tests).
- R6 Windows-only tests (L4 `settings_dir` prefixes, junction pin) must be run on Windows by the implementer and by
  the Fable reviewer; CI (Ubuntu) runs the other settings tests.
- R7 CS-07 L3 recorded as mitigated in the UI (`confirmTypedDelete || !writable`, CS-07 07-2 M2); no store change.
- Implementer: Claude Opus for both slices; security review: Fable 5.2 (DECISIONS #41).
- Archive order: `cs-14-packaging` before `cs-za-hardening`.
