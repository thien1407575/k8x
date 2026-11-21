# CS-H3 G2 review

## G2-H3-1 (reviewed 0c510c2..9e3582f)
- Verdict: APPROVE-WITH-NITS (claude-opus-5-5 security-reviewer; Opus accepts). No Critical/High/Medium.
- Verified: H3-1..H3-7 fixed in code; G1 C1/C2/C3 met in code; OQ-1 = layout.rs comment only; 007a434 is rustfmt/clippy-only
  (no assertion change, precedent ca2c727/94c7d55); allowed files only; `cargo nextest run -p k8x-term` 139/139.
- Carry (non-blocking, fold into a later H3 slice or follow-up):
  - LOW-1 mod.rs `zsh_conflict`: zsh long options ignore case and `_`/`-` (`--no_rcs`, `--NO-RCS`, `--noRcs`) -> not flagged.
    Effect: integration silently off, nonce file stays in the 0700 dir until cleanup; no mark forgery. Fix: normalize `--` args
    (lowercase, strip `-`/`_`) before comparing to `norcs`, or fail closed on unknown long options.
  - LOW-2 residual: the user's `.zshenv` (pre-existing) and `.zprofile` (H3-7) run while `$ZDOTDIR/.zshrc` (nonce) is on disk.
    Not required by C3; record in design.md residuals; candidate fix = separate self-deleting nonce file.
  - NIT `.zprofile` is also written for non-login zsh (unread, no nonce) -> add a comment.
  - NIT the C2 lint keys on the word "nonce"; renamed comparisons would slip by (mitigated by the ct_eq-in-parse_payload lint).
  - NIT H3-6 (`cfg(unix)`) has only a source lint on Windows; CI Linux must be green before merge to p1-integration.
