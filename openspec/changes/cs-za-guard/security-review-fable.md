# cs-za-guard — Zone A security review (Fable 5.2, DECISIONS #41)

Diff `2b142d8..8d18217`. Windows: k8x-core packaging+guard_scripts 52/52, k8x-kube overlay 38/38, k8x-config 53/53.
zone-guard 9 A / 1 B (all allowed); test-integrity OK. 6b0377e judged a legitimate harness fix (case-insensitive FS),
not a weakening.

**Verdict: APPROVE.** Strict tightening; N0 (renames, case), N1, N2, N4, overlay, jsonc nits closed; N3 mostly closed.

## Pre-existing guard bypasses found (Medium) → `cs-za-guard-2`
- M1 C-quoted paths (`"`, `\`, TAB, control chars) are not classified by zone-guard and their `+++` headers are not
  parsed by test-integrity. Fix: `-z` everywhere; fail closed on any unparsed `+++` header.
- M2 A symlink/gitlink entry named like a Zone A directory (`.cargo` → Zone C dir) is not Zone A. Fix: also match
  `"$f/"`; mode 120000/160000 entries and `.gitmodules` are Zone A; pin root `.cargo` is a real directory.
- M3 test-integrity added-line checks evaded by a space in the file name (trailing TAB on `+++`), `.gitattributes`
  `-diff`, or a NUL byte. Fix: `--text --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/`, strip trailing
  TAB, `.gitattributes` (any depth) Zone A; tests for all three. Also fixes `diff.noprefix=true` locally.

## Low
- L1 token pins miss `cargo tauri -v build`, `cargo +stable install`, `tauri-cli@x`, `--config` on install lines ⇒
  allowlist exact command lines instead.
- L2 N3 does not decode TOML escapes ⇒ fail on `\`/quotes in app-manifest keys/headers and root `package` key.
- L3 `generate_context!` pin evadable from Zone B (`generate_context !`, alias, `config_mut`) ⇒ count identifiers,
  forbid `config_mut`/`tauri_build_context`/`generate_context as`.

## Info
`guard.yml` runs scripts/zones.toml from the PR head (CODEOWNERS is the real control; consider base-ref scripts);
`.justfile` / nested justfiles; Unicode/8.3 case folding (theoretical); Zone B `build.rs` could rewrite Tauri inputs;
harness does not clear `GIT_CONFIG_COUNT`/`GIT_CONFIG_PARAMETERS`/`GIT_EXTERNAL_DIFF`/`GIT_TEMPLATE_DIR`.
