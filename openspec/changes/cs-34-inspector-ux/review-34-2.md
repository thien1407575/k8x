# Security review — CS-34 slice 34-2: inspector.* settings keys (Zone A)

Author: Claude Opus. Reviewer: security-reviewer on Fable 5.2 (DECISIONS #41).

Scope: commit 04d7cec vs parent — crates/k8x-config/src/settings.rs, crates/k8x-config/tests/settings.rs (Zone A), ui/src/lib/bindings.ts, ui/src/lib/settings/settings.ts, UI test fixtures/pins.

## Findings

No Critical, High or Medium findings.

### L1 (Low) — `inspectorPodLayout` patch error text is not static
crates/k8x-config/src/settings.rs:466 (surfaced via :492). The field uses the derived enum deserializer, so a bad value produces serde's `unknown variant ...` / `invalid type ...` text, which echoes the caller's input. Same pattern as the existing `terminalWindowsShell` / `workbenchTheme` keys. The echo only returns to the invoking webview; `config_set` traces key names and outcome only. Fix (follow-up, not blocking): add a `patch_layout` deserializer with static text, like `patch_width`.

### L2 (Low) — derived enum accepts the map form
crates/k8x-config/src/settings.rs:466 and :895. `{"tabs": null}` is accepted as `Tabs` in both the patch and the settings file. The stored value is canonical and typed, so there is no injection path; same pattern as the older enum keys. Fix (follow-up): require `Value::String` before `from_value` for all enum keys.

### L3 (Low, test gap) — no Rust test pins the static width error text
crates/k8x-config/tests/settings.rs:2062. `cs34_patch_rejects_bad_values` asserts only `is_err()`. The code is correct (`patch_width` uses a fixed string); only the UI mock test pins the message. Fix: assert the error string equals the static text and does not contain the value (e.g. for `"inspectorWidth": 900`).

### I1 (Info) — misleading mock error text
ui/src/lib/settings/settings.ts:359. Inspector boolean keys reuse "pinned settings must be true or false". It matches what Rust `patch_pin` returns and is static.

## Checked, no issue

- Width: `inspector_width_of` (`as_u64` -> `u16::try_from` -> 320..=640) rejects floats (400.0, 1e3, 400.5), negatives, strings, 65_936, 70000 and u64::MAX. `serde_json` has no `arbitrary_precision` feature in the workspace feature graph.
- Patch: null/absent = untouched; the whole patch is rejected at deserialization, before any I/O; `entries()` re-checks the width range for Rust-built patches and `apply` calls it before any write; `deny_unknown_fields` and the object-only root check are intact.
- File loading: wrong-type or out-of-range values fall back to the default with `InvalidValue` and are not marked modified; the duplicate-root-key list (17 entries) includes all new keys.
- No new `unwrap`/`expect`/`panic!`/`unsafe` in production paths; no Cargo.toml, Cargo.lock or package.json change.
- Key order: seven keys appended after `terminal.windowsShell` (indices 9..15); wire names, order and defaults match across Rust, bindings.ts, settings.ts and ui-ux.md section 8; reset/modified semantics covered by `cs34_store_apply_reset_and_round_trip`.
- UI: `isSettingsSnapshot` requires exactly 16 keys and type-checks all 16 by name; the mock store validates every inspector value before any write.
- Test integrity: old pins changed only for count 9 -> 16, wire-key lists and default fixtures; `csh10_windows_shell_key_is_last...` now pins index 8, forced by the append; `invalid_values_fall_back_to_defaults_with_a_warning` still requires a warning for every key in `ALL` (now 16). `scripts/ci/test-integrity.sh` OK.
- zone-guard: 2 Zone A files, 0 Zone B.

## Test results

- `CARGO_BUILD_JOBS=2 cargo nextest run -p k8x-config`: 128 passed, 0 skipped.
- `CARGO_BUILD_JOBS=2 cargo clippy -p k8x-config --all-targets -- -D warnings`: clean.
- `cargo nextest run -p k8x-core --test wire_settings`: 4 passed.
- `npx vitest run src/lib/settings`: 25 passed.
- `npx tsc --noEmit` (ui): clean.
- Not run: the 8 pre-existing red UI tests for slice 34-6 (out of scope).

VERDICT: APPROVED
Reviewed-Commit: 04d7cec
