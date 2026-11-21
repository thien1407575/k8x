# CS-H3 G1 design review
VERDICT: APPROVED
Reviewed-Commit: a053d4a


- Date: 2026-11-21; reviewed commit 289c9a2 (spec a053d4a, reds 86d27d1, G1 answers 289c9a2)
- Red check (Opus): `cargo test -p k8x-term --test hardening_h3` = 0 passed / 7 failed
- This does NOT replace the DECISIONS #41 Fable 5.2 approval of Zone A slice H3-A (`security-review-h3-a.md`).

Security-Design-Review: APPROVED-WITH-CONDITIONS (claude-opus-5-5, security-reviewer)

## Conditions (implementer adds NEW tests in `crates/k8x-term/tests/hardening_h3_g1.rs`; `hardening_h3.rs` stays READ-ONLY)
- C1 (LOW, H3-1 slice) rc-suppressing flags are conflicts (integration off): bash `--norc`, `--posix`, bare `-`; zsh `-f`, `--no-rcs`,
  bare `-` (and `-f` inside a single-dash cluster). Tests for each.
- C2 (LOW) `ct_eq` is called inside `parse_payload` and no other `==`/`!=` on the nonce exists in `crates/k8x-term/src`; the accumulator
  goes through `std::hint::black_box`. H3-6 compares uids in code (not a comment) reusing the same `md`. New stricter source lints.
- C3 (NIT, H3-7) our `.zprofile` deletes itself BEFORE chaining the user's `.zprofile`; caveat (user `.zprofile` setting ZDOTDIR -> integration
  off for that session, fails safe) documented in the module comment.
- C4 (LOW, Zone A H3-A, Opus) sweep: structural name `layout.json.tmp-<digits>-<digits>`; per-entry `symlink_metadata` + existing
  `trusted_file`/`is_link_like`; `remove_file` only; keep if mtime is future/unreadable; bounded scan count; only after the dir trust check,
  write path only. Tests: link/junction named like a temp (target survives), `layout.json` survives, young temp survives, near-miss names
  survive, a directory named like a temp survives, save succeeds when the sweep errors.
