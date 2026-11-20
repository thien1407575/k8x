# CS-30 G2 review — slice 30-2a (interface-defining, Zone B, BLOCKING)

- Date: 2026-11-20
- Diff: `ddecef9..5c8b7c5` (faa2a80, 4af42db, 323f9c4, 5c8b7c5; 12 files, +1496/-82)
- Verifier: pipeline PASS 2026-11-20T08:02 (nextest/clippy/fmt/ui-check/guard green; only allowed red = `os_random_yields_valid_distinct_nonces`)
- Reviewer: security-reviewer subagent (Sonnet), read-only; Opus gate decision.

## Verdict: APPROVE-WITH-NITS

0 BLOCKER / 0 HIGH / 0 MED. No Zone A file touched; no unwrap/expect/panic/unsafe in prod paths.

G1 carried requirements: M1 met (nonce only in raw Output bytes, never in typed IPC fields or logs);
M2 met (private field, manual Debug, no Serialize/specta, re-validation in `open_detected`);
M3 met (OsRandom fails closed -> plain session, DetectionState::Unavailable, no RandomState fallback);
M4 n/a; M5 met (nonce only in 0600 private script, non-exported var, not in argv/env; self-delete +
session-dir cleanup on exit/abort/spawn failure); M6 n/a (30-3); M7 met (wire re-validation, drop event not bytes);
L1/L2/L3 met. No spoofing path: marks without the exact 128-bit nonce are dropped.

## Findings -> CS-H2 (non-blocking, no fix round)

1. LOW `k8x-term/src/osc.rs:250` nonce compare not constant-time (theoretical) -> XOR-fold compare.
2. LOW `integration/mod.rs:478` pwsh pointer quoting doubles only ASCII `'`; U+2018..U+201B also quote -> double them or fail closed.
3. NIT `integration/mod.rs:581` `fish_conflict` misses clustered flags like `-ic` -> use `contains`.
4. NIT `integration/mod.rs:549/585` bash/zsh: bare operand (script file) not treated as conflict -> reports Active with no marks; align with `pwsh_conflict`.
5. NIT `integration/mod.rs:656,703,752,770,813` self-delete after chaining user rc -> on Unix rm right after reading nonce.
6. NIT `integration/dir.rs:151` `ScriptStore::open` checks mode not uid on Unix -> add uid check (defense in depth).
7. NIT zsh: login shell `.zprofile`/`.zlogin` from user ZDOTDIR skipped -> document or chain.
8. NIT docs: confirm design.md D3 carries M1 wording; CS-19/20 must never expose raw terminal Output/scrollback to agents/logs (D9).

## Not covered
Windows ConPTY mark pass-through behaviour (Q5 probe evidence only); cfg(unix) e2e tests run in ci.yml only.

Gate: g2-cs30-2a DONE -> 30-2b unblocked on the G2 side (still waits maint cs30-q2).
