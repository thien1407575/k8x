# cs-h6-pwsh-history-flood — Tasks

> Routing: ONE slice, Zone B, done by Opus interactively (maintainer-reported regression on the test installer). G2 = `security-reviewer`.

## Slice H6-1 (Zone B)
Allowed files:
- `crates/k8x-term/src/integration/mod.rs` (`PWSH_SCRIPT` hook only)
- NEW `crates/k8x-term/tests/pwsh_history_flood.rs` (acceptance, READ-ONLY after this change)
- `openspec/changes/cs-h6-pwsh-history-flood/**`

READ-ONLY guards that must stay green: `crates/k8x-term/tests/integration_scripts.rs`, `detect_*.rs`, `hardening_h3*.rs`.

## Red status
`cargo test -p k8x-term --test pwsh_history_flood` on the pre-fix script: **1 passed / 4 failed** (history hook present; no wrapper; no guard).
After the fix: 5/5 green; `integration_scripts` 12/12 green.

## Manual real-shell check (Windows PowerShell 5.1, headless PTY via `SessionManager`, temp test not committed)
Counts only (no history content recorded):

| Phase | before fix | after fix |
|---|---|---|
| open → first prompt (6 s) | ~7.5k `633;E`, ~670 `Detected` | 0 `633;E`, 0 `Detected` |
| `echo` typed (also 1 s after open) | echoed | echoed promptly |
| `kubectl get pods -n x` | — | exactly 1 `Detected`, 1 `CommandFinished` |

## Definition of Done
- [x] acceptance test red → green; guards green
- [x] `just check` green (cargo-deny advisory RUSTSEC-2026-0592 pre-existing, unrelated)
- [x] G2 `security-reviewer` (Zone B): APPROVE-WITH-NITS, NIT-1 fixed
- [ ] merged into `ai/cc/p1-integration`; installer rebuilt for maintainer retest
