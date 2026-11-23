# Security review — CS-35-7a `table.*` settings keys (Zone A)

Reviewer: security-reviewer subagent (Claude Fable 5.2), per DECISIONS #41. Author of the change: Claude Opus 5.5 (commit `5deb186`, branch `ai/cc/cs-35-resource-list-ux`). Read-only review; no repository file was modified.

Scope: `git show 5deb186` in `C:/Users/tutat/workspace/k8x-wt/cs-35`. Zone guard against `5deb186~1`: 10 files changed, Zone A = 2 (`crates/k8x-config/src/settings.rs`, `crates/k8x-config/tests/settings.rs`), Zone B = 0.

## Summary

No Critical or High finding. The Zone A store logic is sound: the threshold is validated at the patch boundary, again in `entries()`, and again on file read. A rejected patch writes nothing, and invalid on-disk values fall back to defaults and are preserved byte-for-byte.

There is one Medium finding, and it is a spec contradiction rather than a code defect: the meaning of threshold `0` is stated in opposite ways. It does not block this commit, but it needs a spec-owner ruling before 35-7b / 35-8 wire the setting to the UI. Three Low findings are hardening items that match pre-existing behaviour of the older enum keys.

## Findings

### M1 (Medium) — the meaning of `table.confirmTypeThreshold = 0` is contradictory

- `C:/Users/tutat/workspace/k8x-wt/cs-35/crates/k8x-config/src/settings.rs:143` and `:355` document `0` as "off"; `:355` is exported verbatim into `ui/src/lib/bindings.ts` as "0 = off".
- `openspec/changes/cs-35-resource-list-ux/design.md` §3 (line 36) says "Threshold 0 = always".
- `ui/src/lib/mutation/bulk.ts:47-57` implements "always": `count > threshold`, so `0` requires the typed count for every bulk delete.
- `design.md` §7 item 2 says "(default 10, can be off)", `ui-ux.md:170` says "5..50 or off", and the acceptance test is named `cs35_threshold_is_zero_for_off_or_5_to_50_and_nothing_else`.

So the brief's premise that "0 = off is by design" is only half supported: the design says both.

Scenario: 35-7b builds the Settings control from the "0 = off" comment and labels `0` as "Off". Today a user who picks "Off" gets the strictest behaviour, which is confusing but fail-safe. If a later slice "fixes" `bulkPhrase` to match the label, one value in `settings.json` or one `config_set` patch removes the typed-count gate for bulk deletes of any size. Nothing has ruled that this is intended. `bulkPhrase` has no non-test caller yet, so there is no live exposure in this commit.

Fix: a spec-owner ruling picks one meaning and records it in `design.md`, then all three places are aligned (Rust doc comments and regenerated bindings, `bulk.ts`, the `SETTING_LABELS` text). Add a 35-8 acceptance test that pins the behaviour at `0`, covering both `count = 1` and a large count. If the ruling is "0 = no typed count", restate the threat model in `design.md` line 61, which currently treats an unconfirmed bulk delete as the threat.

### L1 (Low) — enum patch errors echo the rejected value; the commit message overstates

`settings.rs:457-466`: `table_sort_cycle`, `table_hidden_rows_on_filter` and `table_row_menu_hover` use the derived enum deserializer, and its error is passed through at `:480` (`map_err(D::Error::custom)`). Probe output:

- `{"tableSortCycle":"ZZ-MARKER"}` gives ``unknown variant `ZZ-MARKER`, expected `threeState` or `twoState` ``
- `{"tableSortCycle":12345}` gives ``invalid type: integer `12345`, expected string or map``

Only the threshold has static text (`:525`, confirmed for string, float, bool, array, huge and out-of-range inputs). The commit message's "Patch errors use static text only" is therefore not true for three of the four keys.

Impact is low. The text returns only to the IPC caller that sent the value, `config_set` does not log it, and the older enum keys (`workbenchTheme`, `tableDensity`, `terminalWindowsShell`) behave the same way. `cs26b_rejected_patch_error_text_never_echoes_the_value` pins only the group colours and pins.

Fix: route the three enums through a `patch_enum`-style helper like `patch_pin` (string only, static error), and extend the no-echo test to the four `table*` fields, ideally the older enums too.

### L2 (Low) — the map form of an enum is accepted in patch and file (same class as 34-2 L2)

- Patch: `{"tableSortCycle":{"twoState":null}}`, `{"tableHiddenRowsOnFilter":{"keep":null}}` and `{"tableRowMenuHover":{"always":null}}` deserialize successfully. They are normalised to the string on write.
- File: `"table.sortCycle": {"twoState": null}` at `settings.rs:850-863` is read as a valid `twoState`, reported as `modified`, with no warning.

There is no safety impact: the variant set stays closed and `{"ZZ": null}` or `{"twoState": []}` are rejected. But the wire is frozen as a string in design §4, and the UI guard `isSettingsSnapshot` is string-only. `cs35_patch_rejects_wrong_types_...` does not cover the map form.

Fix: require `v.is_string()` before `from_value` in `parse_inner` for the three keys, use the string-only helper from L1 in the patch, and add `{ "<variant>": null }` cases to both tests.

### L3 (Low) — no acceptance test for the new UI guard and mock-validation branches

`ui/src/lib/settings/settings.ts:188-192` (snapshot guard) and `:328-340` (fixture-mode validation) are correct by reading:

- The guard requires exactly 13 keys, enum membership by strict `includes`, and an integer threshold of 0 or 5..=50.
- All validation runs before the first mutation of `mockSnapshot`.

The commit adds no test where `isSettingsSnapshot` rejects a bad table value, or where mock `setSettings` rejects one and leaves the snapshot unchanged. Useful rejection cases: threshold `3`, `10.5`, `"10"`, `51`, `NaN`; enum `"TwoState"` or `{twoState:null}`; a missing key. `settings.test.ts` only gained default fixtures and count pins.

Fix: add these in 35-7b, which owns `ui/src/lib/settings/*`.

## Checklist results (no finding)

- **Threshold type confusion.** `confirm_threshold_of` (`settings.rs:150`) uses `as_u64` then `u8::try_from` then the range check. Probed as rejected in a patch: `"10"`, `10.0`, `1e1`, `0.0`, `-1`, `true`, `[10]`, `{"n":10}`, `1`, `4`, `51`, `255`, `256`, `1000`, `u64::MAX`, and a 26-digit integer. Accepted: `0`, `5`, `6`, `10`, `49`, `50`. No truncation or wrap path exists.
- **Whole-patch atomicity.** `{"tableConfirmTypeThreshold":4,"tableDensity":"comfortable"}` is rejected at deserialization. A Rust-built `SettingsPatch { table_confirm_type_threshold: Some(3), table_density: Some(..) }` returns `Unsupported` from `entries()` before `read_disk`, and no file was created. `apply` still re-parses and checks `is_applied_in`, `untouched_preserved` and `states_preserved` before `write_atomic`.
- **On-disk invalid values.** `3`, `4`, `51`, `-3`, `2.5`, `10.0`, `1e1`, strings, bool, null, array and object all give default `10` plus an `invalidValue` warning carrying the key name only, and the key is not listed in `modified`. Patching another key leaves the invalid entry and its trailing comment untouched. Duplicate keys are `Corrupt`, since all four names were added to the `known` list at `:774`.
- **Reset** works through the generic `remove_key_preserve` path and is covered by the acceptance test.
- **Production-path hygiene.** No `unwrap`, `expect`, `panic!` or `unsafe` in the added Rust; no logging added; `ConfigError` texts are static; no `Cargo.toml` or `Cargo.lock` change.
- **`Settings` stays `Copy`.** Its derived `Deserialize` would accept any `u8`, but no production code deserializes `Settings` from untrusted input (grep found none); values only come from `parse_inner`.
- **Test integrity.** `crates/k8x-config/tests/cs35_table_settings.rs` is unchanged since the red commit `3927856`. The `tests/settings.rs` edits only add the four keys to the wire fixture and the invalid-values fixture, plus a rustfmt reflow. The UI test edits are fixtures and the 9 to 13 pin. No assertion was loosened or removed.
- **Tauri surface.** No capability or CSP change, no new command; `config_set` still takes the typed `SettingsPatch` with `deny_unknown_fields`.

## Tests run (worktree `C:/Users/tutat/workspace/k8x-wt/cs-35`, HEAD = `5deb186`)

- `CARGO_BUILD_JOBS=2 cargo nextest run -p k8x-config`: 132 passed, 0 failed, 0 skipped. This includes all 9 `cs35_table_settings` tests; there were no `safe_cluster_guard` failures.
- `CARGO_BUILD_JOBS=2 cargo clippy -p k8x-config -- -D warnings`: clean.
- `CARGO_BUILD_JOBS=2 cargo nextest run -p k8x-core --test wire_settings`: 1 passed.
- `bash scripts/ci/zone-guard.sh 5deb186~1`: zoneA=2, zoneB=0.
- A throwaway probe binary, built outside the repo against `k8x-config` and deleted afterwards along with its build output, produced the patch, file and store results quoted above. `git status` is clean.
- Not run: `just ui-check` (vitest/tsc). The UI part was reviewed by reading only.

## Non-blocking notes

- **Scope.** `tasks.md` lists only `settings.rs` and the generated `bindings.ts` for 35-7a. The commit also edits `ui/src/lib/settings/settings.ts` (35-7b territory) and six UI test files. The reason given, keeping `tsc` green after the wire shape grew, is plausible, and the test edits fall under the "Superseded" count rule. The spec owner should acknowledge the `settings.ts` edit explicitly or amend `tasks.md`.
- **`-0` in the file.** `"table.confirmTypeThreshold": -0` is read as `0` (valid, modified), while a raw `-0` in a patch is rejected. This is harmless because `0` is a legal value, but it is one more reason to settle M1.
- **Stale comment.** `tests/settings.rs:1921` says "Superseded by CS-35", but the assertion (index 8 is `terminal.windowsShell`) still holds as written and only the test name `..._is_last_...` is out of date. Similarly, the `settings.test.ts:391` title still says "exactly 8 value keys".
- **Error text.** The threshold error names the wire field (`tableConfirmTypeThreshold`), while the mock uses the generic "invalid table setting value" for enums. Align the two when L1 is fixed.

VERDICT: APPROVED
Reviewed-Commit: 5deb186
