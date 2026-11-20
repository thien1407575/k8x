# Escalation IA-26-0b-a — self-contradictory acceptance cases in settings.test.ts

Status: RESOLVED 2026-11-19 — the maintainer approved the test-only fix (answer: "Cho sửa test (Recommended)"); Opus applied it. settings.test.ts 22/22.

## Finding
`ui/src/lib/settings/settings.test.ts` requires both:
- l.84 and l.360: `DEFAULT_SETTINGS` has exactly 8 keys, including the three pins set to `true`;
- l.388 and l.446: `{ ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS } }` is "the old 5-key shape" and must be rejected (l.388) or trigger a refetch (l.446).

Once `DEFAULT_SETTINGS` has 8 keys, that literal is a valid 8-key snapshot. No implementation can satisfy both requirements. This is a planner defect from the red pass.

## Implementation status
The Rust side passes (settings + wire_settings 62/62; k8x-config + k8x-core 379/379; clippy clean). In `settings.test.ts`, 20/22 pass; the only failures are those 2 cases. tsc is clean.

## Proposed test-only fix (intent unchanged)
Add a helper `fiveKeyValues()` that copies `DEFAULT_SETTINGS` and deletes the three pin keys. Use it at l.388 and l.446 in place of `{ ...DEFAULT_SETTINGS }`. No assertion changes.
