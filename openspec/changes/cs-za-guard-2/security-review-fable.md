# cs-za-guard-2 — Zone A security review (Fable 5.2, DECISIONS #41)

Diff `7d26218..9bf840e`. Windows 11, Git Bash 5.3.9: packaging + guard_scripts 69/69; zone-guard 7 A / 0 B;
test-integrity OK; empty diff and unknown base ref behave (exit 0 / exit 128).

**Verdict: APPROVE.** M1, M2, M3, L1, L2, L3 and the Info items are closed (PoCs re-run). No regressions: ordinary
renames, spaces, non-ASCII, CRLF content/checkout, invalid UTF-8 names, header state machine, 1500-file scale all fine.
`guard.yml` fail-closed behaviour is correct.

## Low
- F1 `color.ui=always` hid added lines from test-integrity (local only). **Fixed by the spec owner**: `--no-color` on
  the section-2 diff.
- F3 production-path match was case-sensitive (`SRC/`, `CRATES/`). **Fixed by the spec owner**: `${current,,}`.
- Follow-ups: F2 an early `#[cfg(test)]` disables the unwrap heuristic for the rest of the file (consider
  `clippy::unwrap_used` outside tests); F4 L1 pins are per line (continuations); F5 `include!` in app `src` could
  pull a Zone B `generate_context!` call; design §4 items (guard.yml from PR head, Zone B build.rs, justfile
  import/mod, Unicode/8.3 folding).
