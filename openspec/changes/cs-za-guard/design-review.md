# cs-za-guard — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: b2cfa76

Pre-approved by spec owner for a guard-only change; rulings N0–N4 per Fable review
(`openspec/changes/cs-za-hardening/security-review-fable.md`). `ui-ux.md` = N/A (no UI).

## Rulings
- R1 (N0) Guard scripts use `--no-renames` + `core.quotePath=false`. Path classification is case-insensitive, by
  lower-casing the path and the glob. Line-content checks in test-integrity stay case-sensitive: a global
  `nocasematch` would flag existing code.
- R2 (N1/N2/N4) New Zone A entries: `crates/k8x-app/Info.plist`, `crates/k8x-app/permissions/*`,
  `crates/k8x-app/.taurignore`, `justfile`, `crates/k8x-core/tests/packaging.rs`,
  `crates/k8x-core/tests/guard_scripts.rs`. The new guard test file is Zone A because it pins the guard itself.
- R3 (N2) The workflow `cargo install` pins apply to the justfile only partly:
  - applied: `--locked`, crates.io-only sources, no binstall, one line, tauri-cli `=2.12.4`;
  - not applied: exact `--version =X.Y.Z` for the `just setup` dev tools. That is a follow-up, because choosing tool
    versions is a maintainer decision.
- R4 (N3) No TOML parser dependency is added. Keys are normalised (quotes and whitespace stripped, section-prefixed),
  and `package.build` is refused in any spelling.
- R5 (Info) Overlay `%LOCALAPPDATA%` uses the same drive-letter-only rule as `settings_dir`, via a private helper in
  k8x-kube (no new cross-crate dependency). The test is `cfg(windows)`. It is verified on Windows by the implementer
  and the reviewer (as cs-za-hardening R6).
- R6 Planner and Zone A implementer are both Claude Opus for this change (DECISIONS #41). An independent Fable 5.2
  security review is required before merge.
