# cs-za-hardening — Zone A security review (Fable 5.2, DECISIONS #41)

Diff `840f249..10fe3f4` (687d4aa za-14, 10fe3f4 za-07). Windows re-run (R6): k8x-config 53/53, packaging 37/37.
Tests unchanged since red (53021e6). test-integrity OK; zone-guard: 6 Zone A files, all allowed.

**Verdict: APPROVE.** No Critical/High.

## Closed
CS-14: M1 (named vectors), M2, L1, L2, L3, L4, L5, L6 (recipes). CS-07: L1, L2, L4, L5; L3 mitigated in UI (R7);
L6 deferred. PoCs: escaped/single-quoted/unquoted duplicate keys ⇒ Corrupt; all 25 parser-whitespace chars around
commas; UNC/device/volume/GLOBALROOT prefixes refused, DOS devices return fast.

## New findings → follow-up change `cs-za-guard` (spec owner)
- N0 (Medium, pre-existing) `scripts/ci/zone-guard.sh` uses rename-detecting `git diff --name-only` (only the
  destination path) and case-sensitive matching: `git mv` of a Zone A file to a Zone C path passes with zoneA=0;
  `.CARGO/` / `TAURI.WINDOWS.CONF.JSON` classify as Zone C. Same for test-integrity `--diff-filter=D`.
  Fix: `--no-renames`, case-insensitive matching, pin against case-variant `.cargo`.
- N1 (Low) `crates/k8x-app/Info.plist` (and `permissions/*`, `.taurignore`) are Tauri inputs in Zone C. Fix: Zone A
  + a pin that `crates/k8x-app` top-level entries are exactly the known set.
- N2 (Low) justfile pins are string matches (`-c../x`, `TAURI_APP_PATH`, double spaces, `cargo install --git` in a
  recipe). Fix: justfile → Zone A, plus tighter token-based pins.
- N3 (Low) `"build" = …` / `package.build` in app Cargo.toml evades the pin. Fix: parse TOML.
- N4 (Low) pins live in Zone B `crates/k8x-core/tests/packaging.rs`. Fix: make it Zone A.

## Info
- L4 residual: mapped/subst drive letters still pass; 03-security wording "local drive" → "drive-letter path".
- `k8x-kube/src/kubeconfig/overlay.rs:260` accepts any absolute `%LOCALAPPDATA%` incl. UNC — same check needed.
- Pin `generate_context!()` called with no argument.
- Nits: `jsonc.rs:179` doc example lost its escape; `into_string()` → `as_str()`.
