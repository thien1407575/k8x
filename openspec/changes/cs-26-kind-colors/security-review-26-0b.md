# Security review — 26-0b panel pin settings (Zone A)

Reviewer: `security-reviewer` subagent on Claude Fable 5.2 (DECISIONS #41), 2026-11-19. Author: Claude Opus 5.5.
Verdict: **APPROVE-WITH-NITS**. No Critical, High or Medium findings.

## Findings
- **Low-1 — RESOLVED:** the stale/forged-snapshot rejection had no green test while IA-26-0b-a was open. The maintainer approved the test-only fix, which was applied; `settings.test.ts` is now 22/22.
- **Low-2 — pre-existing, follow-up:** other `SettingsPatch` fields still return serde text that echoes the input (for example `invalid type: string "X"`). The text goes back only to the IPC caller that sent it. The pins and group colours use static text. Not in scope for this slice.
- **Info:** only the first pin field carries the "see `patch_pin`" comment.

## Checked, no issue
- `patch_pin` accepts only a JSON boolean; null or absent means untouched; static error text. A non-object patch is rejected.
- `deny_unknown_fields` is kept, and the wire and domain twins match.
- On file parse, `as_bool` only; an invalid value falls back to the default with a warning that does not echo the value. The pins are in the duplicate-key `known` list.
- `SettingKey::ALL` has 8 entries, and `keys`, `entries` and `is_applied_in` cover every pin.
- No unwrap, expect, panic, unsafe, logging or new dependencies. The bindings diff covers only the 3 fields and the key union.
- The UI's `isSettingsSnapshot` requires exactly 8 keys with strict booleans. The mock validates before writing, and reset restores `true`.

## Tests
- `k8x-config` settings: 61/61. `wire_settings`: pass. `k8x-config` + `k8x-core` in full: 379/379. clippy `-D warnings`: clean.
- UI: tsc 0, eslint 0, `src/lib/settings` 22/22. Red cases in 26-4, 26-5 and 26-6 are expected.
