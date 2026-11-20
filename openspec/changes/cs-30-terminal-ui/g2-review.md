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

---

# CS-30 whole-change G2 review (30-2b + 30-3, Zone B + C)

- Date: 2026-11-20
- Diff: `94c7d55..1485a33` (33 commits, 62 files); focus on what is new since 30-2a.
- Reviewer: security-reviewer subagent (Sonnet), read-only; Opus gate decision.

## Verdict: APPROVE-WITH-NITS

0 BLOCKER / 0 HIGH / 0 MED. No Zone A file touched. `BASE_REF=94c7d55 just guard`: zone-guard lists only [B] files;
test-integrity = 3 dependency-manifest findings (root/k8x-term/k8x-intent Cargo.toml) for the maintainer-approved
Q2 `getrandom` dep. **Integrity-ack: granted by Opus** (Q2 approved 2026-11-20; Cargo.lock adds only one dependency
edge to the existing getrandom 0.4.3, no new crate/version).

Checked: OsRandom fails closed (static error, plain session); chips/links never auto-execute (click / Ctrl+click,
`registry.dispatch` only, no PTY write); no innerHTML / window.open / URL sinks; D9 holds (no terminal data in logs
or IPC beyond design); CLI bar reuses palette items, own-key alias lookup, in-memory history; both new commands
`agentAllowed:false`; IA-30-3-a insert-only (tightens agent-forbidden lists); no unwrap/expect/panic/unsafe in prod.

## Findings -> CS-H2 (non-blocking)

9. LOW `ui/src/lib/terminal/linkify.ts:97-105` + `App.tsx:1203`: known-name gate uses the pod cache for any
   `get <kind>` -> gate linkify on `intent.resource` = pods until other caches exist.
10. NIT `TerminalView.tsx:~395`: `linkIntent` not cleared when later non-`get` output scrolls in (stale link UX, S5 accepted).
