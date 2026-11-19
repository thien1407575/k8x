# Security review — CS-H2-1 (clippy deny gate)

Reviewer: security-reviewer subagent (model fable), static review of commit 42c04c6.

VERDICT: APPROVE

- Files: exactly `justfile`, `.github/workflows/ci.yml`, `docs/agent/02-conventions.md` (1 insertion each) — matches the H2-1 allowed list.
- Gate string is byte-identical to design.md and `CLIPPY_GATE` in `hardening_h2.rs`; the existing `--all-targets -D warnings` gate is kept.
- No `continue-on-error`, `if:`, `|| true`, or `${{ }}` interpolation; no clippy.toml / `[lints]` / `allow(clippy::unwrap_used|expect_used)` bypass in the tree.

Low findings (non-blocking, recorded as follow-ups):
- L1: the conventions line can be read as also enforcing `panic!`/`unsafe`; reword in a later docs touch.
- L2: tests pin presence of the gate, not effectiveness (a later `|| true` would pass); a stricter assertion is a planner follow-up.
- L3: CI lints Linux/default features only; `clippy.toml`/`.clippy.toml` are not Zone A (same residual as design-review Q2).

Reviewed-Commit: 42c04c6
