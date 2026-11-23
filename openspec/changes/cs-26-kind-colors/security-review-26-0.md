# Security review — CS-26-0 `workbench.groupColors` (Zone A)

- Range: `bbdcebb..be59bc9` (a9900aa fixture integrity-ack + be59bc9 implementation)
- Writer: Claude Opus 5.5 (implementer subagent). Reviewer: Claude Fable 5.2 `security-reviewer` (DECISIONS #41).
- Date: 2026-11-19

VERDICT: APPROVE

## Verification run before review

- `cargo test -p k8x-config` — 49 settings + 14 lib pass
- `cargo clippy -D warnings` clean; unwrap/expect gate clean
- `just gen-types` — no `bindings.ts` diff
- `cargo nextest run -p k8x-core --test wire_settings --test packaging` — 51/51
- vitest — remaining reds are the expected 26-3 reds only

## Findings

- **Low-1** — drift between `SettingsPatch` and the private `SettingsPatchWire` twin (`rename`, `deny_unknown_fields`, field set) is not caught by any test. Fix: carried into the 26-0b red-test pass — an all-`Some` patch round-trips through `to_value`/`from_value` unchanged, its key set equals the exact camelCase list, and each new field has an unknown-field rejection case.
- **Low-2** — patch-path pins missing. Carried into 26-0b red tests: the rejection error text never contains the rejected value (marker check); `{"workbenchGroupColors": null}` yields an empty map; the sequence form `[null,null,null,null,["#000000"]]` is rejected.
- **Info** — duplicate keys inside the patch object are last-wins (matches OQ-26-11); stray empty `///` at `settings.rs:115`; `mockGroupColors` uses `Object.entries` (mock mode only); 26-3 must call `isGroupColors` at the CSS sink, and the non-mock `getSettings`/`setSettings` path skips `isSettingsSnapshot` — re-review at 26-3 G2.
