# cs-za-guard-2 — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: 1f4a42b

Pre-approved by spec owner for a guard-only change; rulings M1–M3, L1–L3 and the Info items per the Fable review
(`openspec/changes/cs-za-guard/security-review-fable.md`). `ui-ux.md` = N/A (no UI).

## Rulings
- R1 (M1) zone-guard reads `--raw -z`, and test-integrity reads `-z` for name lists. Diff headers git still has to
  C-quote are a finding (fail closed), not decoded.
- R2 (M2) Every symlink (120000) and gitlink (160000) entry is Zone A wherever it is. A name that matches a Zone A
  directory glob when suffixed with `/` is Zone A.
- R3 (M3) The added-line scan uses `--text --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/`, a
  header-state parser, and a trailing-TAB strip.
- R4 Both scripts fail when git fails (temp-file capture under `set -e`). This is a bonus fix: an unknown base ref
  previously reported "0 changed".
- R5 (L1) An exact per-file line allowlist replaces token heuristics for Tauri / `binstall` / `cargo … install` lines.
  The existing za-14/zag token pins stay; they are not weakened.
- R6 (L2) App-manifest keys and headers must be bare, and there are no root-level keys.
- R7 (L3) `generate_context` occurs once, as `tauri::generate_context!()`. `config_mut`, `tauri_build_context` and
  `set_config` are banned in `crates/k8x-app/src`.
- R8 (Info) `.justfile`, nested `justfile`/`.justfile`, `.gitattributes` at any depth and `.gitmodules` are Zone A.
  The harness clears every inherited `GIT_*` variable.
- R9 Deferred: the `guard.yml` base-ref scripts, Unicode/8.3 folding, and Zone B `build.rs` (design §4).
